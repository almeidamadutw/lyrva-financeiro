-- Only aggregate a unit after the caller's scope check. Activation and replacements
-- follow the same current estimate as checkout. Never add unlinked payment headers.
set local lock_timeout='3s';

create or replace function private.production_summary(p_unit bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
  with plans as materialized (
    select e.approved_on,p.estimate_id,p.items,p.checked_at
    from private.checkout_estimates e
    left join private.clinicorp_production p on p.estimate_id=e.id
    where e.unit_id=p_unit and e.active and e.unlinked_header is null
  ), required as (
    -- Include approval windows preceding the DRE. An older plan can be executed today.
    select d::date as period from generate_series(
      date_trunc('month',(select min(approved_on) from plans)::timestamp),
      date_trunc('month',now() at time zone 'America/Sao_Paulo'),interval '1 month') d
  ), coverage as (
    select count(*)=0 or bool_or(w.checked_at is null) missing,
      bool_or(w.checked_at<now()-interval '48 hours') stale
    from required r left join private.checkout_windows w on w.period=r.period and w.unit_id=p_unit
  ), executions as materialized (
    select x->>'id' as item_id,left(x->>'day',7) as period,(x->>'cents')::bigint as cents
    from plans p cross join lateral jsonb_array_elements(p.items) x
  ), totals as (
    select period,sum(cents) cents,count(*) as n
    from executions where period>='2026-01' group by period
  )
  select jsonb_build_object('issue',case
    when c.missing or exists(select from plans where estimate_id is null) then 'loading'
    when c.stale or exists(select from plans where checked_at<now()-interval '48 hours')
      or not exists(select from private.checkout_sources s where unit_id=p_unit and enabled and not last_error)
      then 'stale'
    when exists(select from plans where items is null)
      or exists(select from executions group by item_id having count(*)>1) then 'invalid'
    end,
    'months',(select jsonb_object_agg(period,jsonb_build_object('count',n,'cents',cents)) from totals))
  from coverage c
$$;

-- A zero-priced procedure is valid. No execution record is not sufficient evidence
-- of zero income. A recorded exception replaces (never adds to) the automatic value.
create or replace function private.production_basis(summary jsonb,period date,manual bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
  with month_data as (
    select summary->'months'->to_char(period,'YYYY-MM') as m
  ), state as (
    select coalesce(summary->>'issue',case when m is null then 'empty' end) issue,
      coalesce((m->>'count')::integer,0) n,
      case when summary->>'issue' is null then (m->>'cents')::bigint end automatic
    from month_data
  )
  select jsonb_build_object('revenueCents',coalesce(manual,automatic),
    'automaticRevenueCents',automatic,'procedureCount',n,'revenueIssue',issue,
    'revenueSource',case when manual is not null then 'manual'
      when automatic is not null then 'clinicorp' else 'pending' end)
  from state
$$;
revoke all on function private.production_summary(bigint),private.production_basis(jsonb,date,bigint)
  from public,anon,authenticated,service_role;

create or replace function private.mc_finance(p_unit bigint,p_period date,p_manager boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  with windows as materialized (
    select b.period,b.through_day,b.checked_at,b.payload,b.last_error
    from private.clinicorp_month_books b where b.unit_id=p_unit
      and b.period>=date '2026-01-01' and b.period<=(now() at time zone 'America/Sao_Paulo')::date
  ), active as (
    select * from windows where period=p_period
  ), costs as (
    select coalesce(sum((line->>'cents')::bigint) filter(where line->>'competence'=to_char(p_period,'YYYY-MM-DD')),0) expenses,
      coalesce(sum((line->>'cents')::bigint) filter(where w.period=p_period and line->>'competence' is null),0) undated
    from windows w cross join lateral jsonb_array_elements(w.payload->'expenses') line
  ), settings as (
    select * from private.month_basis where unit_id=p_unit and period=p_period order by revision desc limit 1
  )
  select jsonb_build_object('source',a.payload,'checkedAt',a.checked_at,'throughDay',a.through_day,
    'cutoffPending',coalesce(a.checked_at < private.month_book_cutoff(p_period,now()),false),
    'failed',a.last_error is not null or coalesce(a.checked_at < private.month_book_cutoff(p_period,now()),false) or coalesce(a.payload ? 'incomeReview', false),
    'basis',case when p_manager then jsonb_build_object(
      'periods',(select count(*) from windows w where w.payload is not null and w.checked_at is not null
        and w.last_error is null and w.checked_at>=private.month_book_cutoff(w.period,now())
        and w.through_day>=least((w.period+interval '1 month')::date-1,(now() at time zone 'America/Sao_Paulo')::date)),
      'expected',((extract(year from now() at time zone 'America/Sao_Paulo')::int-2026)*12+
        extract(month from now() at time zone 'America/Sao_Paulo')::int),
      'expenseCents',c.expenses,'undatedCents',c.undated,'revision',coalesce(s.revision,0),
      'openingCents',s.opening_cents,'extraCostsCents',coalesce(s.extra_cents,0),
      'excludedCents',coalesce(s.excluded_cents,0),'note',s.note)
      || private.production_basis(private.production_summary(p_unit),p_period,s.revenue_cents) end)
  from costs c left join active a on true left join settings s on true
$$;
revoke all on function private.mc_finance(bigint,date,boolean) from public,anon,authenticated,service_role;

create or replace function private.monthly_dre(p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  first_period date;
  expected integer := (extract(year from today)::integer - 2026) * 12 + extract(month from today)::integer;
  result jsonb;
begin
  if auth.uid() is null or private.can_view_management_data() is not true
     or private.current_user_operational_area() is distinct from 'management' then
    raise exception 'DRE disponível somente para a gestão.' using errcode='42501';
  end if;
  if p_month is null or not isfinite(p_month) or p_month < date '2026-01-01'
     or p_month > today or extract(day from p_month) <> 1 then
    raise exception 'Confira a competência da DRE.' using errcode='22023';
  end if;
  first_period := greatest(date '2026-01-01', (p_month - interval '11 months')::date);

  with scope as materialized (
    select u.id, u.code
    from private.checkout_units() u
    where u.code in ('sorocaba','salto_de_pirapora') and private.ra_allowed(u.id) is true
  ), production as materialized (
    select id,private.production_summary(id) as summary from scope
  ), periods as (
    select d::date as period
    from generate_series(first_period::timestamp,p_month::timestamp,interval '1 month') m(d)
  ), books as materialized (
    -- A payment outside the displayed range may belong to a displayed month.
    -- Match the local day cutoff and history coverage of private.mc_finance.
    select b.unit_id, b.period, b.payload, b.checked_at, b.through_day,
      (b.payload is not null and b.last_error is null
        and b.checked_at >= private.month_book_cutoff(b.period,now())
        and b.through_day >= least(today,(b.period+interval '1 month')::date-1)) is true as covered
    from scope u join private.clinicorp_month_books b on b.unit_id=u.id
    where b.period between date '2026-01-01' and today
  ), history as (
    select unit_id, count(*) filter(where covered) as covered_months from books group by unit_id
  ), payments as (
    -- Undated expenses appear only in the warning for the payment month.
    select b.unit_id, coalesce((e->>'competence')::date,b.period) as period,
      case when e->>'competence' is not null then e->>'category' end as category,
      (e->>'cents')::bigint as cents
    from books b cross join lateral jsonb_array_elements(b.payload->'expenses') e
  ), grouped as (
    select unit_id, period, category, sum(cents) as cents
    from payments where period between first_period and p_month
    group by unit_id,period,category
  ), expenses as (
    select unit_id, period,
      sum(cents) filter(where category is not null) as expense_cents,
      sum(cents) filter(where category is null) as undated_cents,
      jsonb_agg(jsonb_build_object('category',category,'cents',cents) order by cents desc,category)
        filter(where category is not null) as categories
    from grouped group by unit_id,period
  ), unit_reports as (
    select u.code, jsonb_agg(jsonb_build_object(
      'month',m.period, 'checkedAt',b.checked_at, 'throughDay',b.through_day,
      'closed',coalesce(event.action='close',false),
      'available',b.payload is not null,
      'failed',b.covered is not true or coalesce(b.payload ? 'incomeReview',false),
      'incomeReview',coalesce(b.payload ? 'incomeReview',false),
      'excludedAccount',coalesce(b.payload ? 'excludedAccount',false),
      'partialHistory',coalesce(h.covered_months,0)<expected,
      'paidCents',b.payload->'outCents', 'salesCents',b.payload->'salesCents',
      'expenseCents',coalesce(e.expense_cents,0), 'undatedCents',coalesce(e.undated_cents,0),
      'receivedCents',case when b.covered and not b.payload ? 'incomeReview' then b.payload->'inCents' end,
      'extraCostsCents',coalesce(s.extra_cents,0),
      'excludedCents',coalesce(s.excluded_cents,0), 'categories',coalesce(e.categories,'[]'::jsonb)
    ) || private.production_basis(pr.summary,m.period,s.revenue_cents) order by m.period) as months
    from scope u join production pr on pr.id=u.id cross join periods m
    left join books b on b.unit_id=u.id and b.period=m.period
    left join history h on h.unit_id=u.id
    left join expenses e on e.unit_id=u.id and e.period=m.period
    left join lateral (
      select r.revenue_cents,r.extra_cents,r.excluded_cents from private.month_basis r
      where r.unit_id=u.id and r.period=m.period order by r.revision desc limit 1
    ) s on true
    left join lateral (
      select c.action from private.monthly_closing_events c
      where c.unit_id=u.id and c.period=m.period order by c.revision desc limit 1
    ) event on true
    group by u.code
  )
  select jsonb_agg(jsonb_build_object('code',code,'months',months) order by (code='sorocaba') desc)
    into result from unit_reports;
  if result is null then
    raise exception 'Nenhuma unidade disponível para a DRE.' using errcode='42501';
  end if;
  return jsonb_build_object('month',p_month,'today',today,'readAt',statement_timestamp(),'units',result);
end;
$$;
