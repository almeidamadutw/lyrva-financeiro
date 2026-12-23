-- Read-only current management figures, including the state of the closing.
-- Saved reports and management notes never leave their respective tables.
set local lock_timeout = '3s';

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
      'revenueCents',s.revenue_cents, 'extraCostsCents',coalesce(s.extra_cents,0),
      'excludedCents',coalesce(s.excluded_cents,0), 'categories',coalesce(e.categories,'[]'::jsonb)
    ) order by m.period) as months
    from scope u cross join periods m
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

create or replace function public.monthly_dre(p_month date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.monthly_dre(p_month)
$$;
revoke all on function public.monthly_dre(date),private.monthly_dre(date)
  from public,anon,authenticated,service_role;
grant execute on function public.monthly_dre(date),private.monthly_dre(date) to authenticated;
notify pgrst,'reload schema';
