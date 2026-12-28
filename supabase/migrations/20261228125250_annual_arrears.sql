set local lock_timeout = '3s';

-- A current Clinicorp snapshot cannot reconstruct a historical balance.
-- One observation per unit/month, replaced only within that month. The two
-- internal maps keep title keys, local owner IDs, dates and cents only.
create table if not exists private.annual_arrears_periods (
  unit_id bigint not null references public.units(id),
  period date not null check (extract(day from period)=1),
  as_of timestamptz not null,
  at_cutoff boolean not null,
  stock jsonb not null,
  seen jsonb not null,
  unverified integer not null check (unverified>=0),
  opening_cents bigint check (opening_cents>=0),
  new_cents bigint check (new_cents>=0),
  recovered_cents bigint check (recovered_cents>=0),
  renegotiated_cents bigint check (renegotiated_cents>=0),
  discount_cents bigint check (discount_cents>=0),
  cancelled_cents bigint check (cancelled_cents>=0),
  adjustment_cents bigint,
  closing_cents bigint not null check (closing_cents>=0),
  warning text,
  primary key(unit_id,period),
  check (num_nonnulls(opening_cents,new_cents,recovered_cents,renegotiated_cents,
    discount_cents,cancelled_cents,adjustment_cents) in (0,7)),
  check (opening_cents + new_cents - recovered_cents - renegotiated_cents -
    discount_cents - cancelled_cents + adjustment_cents = closing_cents)
);
alter table private.annual_arrears_periods enable row level security;
revoke all on private.annual_arrears_periods from public,anon,authenticated,service_role;

-- Same verified overdue portfolio as mc_collections, without a lower bound
-- on due date or the contact queue's business-day grace period.
create or replace function private.arrears_measure(p_unit bigint)
returns private.annual_arrears_periods
language plpgsql stable security invoker set search_path='' as $$
declare
  local_now timestamp := statement_timestamp() at time zone 'America/Sao_Paulo';
  today date := local_now::date;
  seeded timestamptz;
  r private.annual_arrears_periods;
  prior private.annual_arrears_periods;
  first_seen jsonb;
  has_changes boolean;
begin
  select seeded_at into seeded from private.clinicorp_sync_control where singleton;
  if seeded is null or not exists (
    select from public.clinicorp_payment_snapshot s where s.unit_id=p_unit
      and s.source_presence='present' and s.source_presence_checked_at>=seeded
  ) then return null; end if;

  r.unit_id := p_unit;
  r.period := date_trunc('month',local_now)::date;
  r.as_of := statement_timestamp();
  r.at_cutoff := local_now >= r.period + interval '1 month' - interval '15 minutes';
  with portfolio as (
    select i.clinicorp_installment_id as title,pu.id as owner_id,i.due_date,
      round(i.expected_amount*100)::bigint as cents,
      (s.source_presence='present' and s.source_presence_checked_at>=seeded
        and s.amount=i.expected_amount and i.paid_amount=0 and s.due_date=i.due_date
        and s.clinicorp_patient_id=pu.clinicorp_patient_id
        and not s.payment_received and not s.payment_confirmed and not s.cancelled) is true as verified
    from public.collection_cases cc
    join public.patient_units pu on pu.id=cc.patient_unit_id and pu.unit_id=cc.unit_id
      and pu.is_active and pu.settled_at is null and pu.clinicorp_patient_id is not null
    join public.installments i on i.id=cc.installment_id and i.unit_id=cc.unit_id
      and i.source='clinicorp' and i.clinicorp_source_state='open'
      and i.status not in ('paid','cancelled','refunded')
      and i.expected_amount>i.paid_amount and i.due_date<today
    join lateral (
      select pp.id from public.payment_plans pp
      where pp.id=i.payment_plan_id and pp.unit_id=i.unit_id and pp.patient_unit_id=pu.id
        and pp.source='clinicorp' and pp.status='active' and pp.archived_at is null
        and (pp.payment_method='boleto' or private.clinicorp_verified_open_boleto_installment(i.id))
      limit 1
    ) plan on true
    left join public.clinicorp_payment_snapshot s on s.unit_id=cc.unit_id
      and s.clinicorp_payment_id=i.clinicorp_installment_id
    where cc.unit_id=p_unit and cc.status not in ('paid','closed')
  )
  select coalesce(jsonb_object_agg(title,jsonb_build_object('owner',owner_id,'due',due_date,'day',today,'cents',cents))
           filter(where verified),'{}'::jsonb),
         coalesce(sum(cents) filter(where verified),0),count(*) filter(where not verified)
    into r.stock,r.closing_cents,r.unverified from portfolio;
  -- A wholly unverified open portfolio is a gap, not a confirmed zero.
  if r.unverified>0 and r.stock='{}'::jsonb then return null; end if;

  select * into prior from private.annual_arrears_periods
    where unit_id=p_unit and period=(r.period-interval '1 month')::date and at_cutoff;
  if not found then
    r.seen := r.stock;
    r.warning := 'Sem saldo de abertura observado na virada anterior. Apenas a posição verificada está disponível.';
    return r;
  end if;
  r.opening_cents := prior.closing_cents;
  -- Right-hand keys win. Reopened debts and repeated samples never multiply
  -- an entry or a receipt. Recompute movements only within the active month.
  select seen into first_seen from private.annual_arrears_periods
    where unit_id=p_unit and period=r.period;
  r.seen := r.stock || coalesce(first_seen,prior.stock);

  with titles as materialized (
    select k.key as title,(k.value->>'owner')::bigint as owner_id,(k.value->>'due')::date as due,
      (k.value->>'day')::date as observed,(k.value->>'cents')::bigint as cents,
      (r.stock->k.key->>'cents')::bigint as remaining,
      prior.stock ? k.key as opening
    from jsonb_each(r.seen) k
  ), removed as materialized (
    -- Never infer cash from the case status, negotiation or disappearance.
    select t.title,t.cents,a.id as agreement,
      case
        when a.id is not null then 'agreement'
        when s.cancelled or upper(btrim(s.raw->>'ExternalStatus')) in ('CANCELED','CANCELLED') then 'cancelled'
        when s.payment_received and s.payment_confirmed and not s.cancelled
          and upper(btrim(coalesce(s.raw->>'ExternalStatus',''))) in ('','PAID')
          and btrim(coalesce(s.raw->>'Canceled',''))='' and btrim(coalesce(s.raw->>'CancelInstallment',''))=''
          and coalesce(private.clinicorp_posting_day(s.raw->>'ReceivedDate'),
                       private.clinicorp_posting_day(s.raw->>'ConfirmedDate'))
              between greatest(t.due+1,r.period,t.observed) and today
          and i.expected_amount=s.amount and i.due_date=t.due and i.paid_amount in (0,s.amount)
          and i.status not in ('cancelled','refunded','chargeback')
          and not exists (
            select from public.payments p where p.unit_id=p_unit and p.source='clinicorp'
              and (p.clinicorp_payment_id=t.title or p.installment_id=i.id)
              and (p.reversed_at is not null or p.status in ('reversed','refunded','chargeback')
                or (p.clinicorp_payment_id=t.title and p.amount is distinct from s.amount))
          ) then 'received'
      end as reason
    from titles t
    left join public.patient_units pu on pu.id=t.owner_id and pu.unit_id=p_unit
    left join public.clinicorp_payment_snapshot s on s.unit_id=p_unit and s.clinicorp_payment_id=t.title
      and s.clinicorp_patient_id=pu.clinicorp_patient_id and s.source_presence='present'
      and s.source_presence_checked_at>=seeded and s.amount*100=t.cents and s.due_date=t.due
    left join public.installments i on i.unit_id=p_unit and i.source='clinicorp'
      and i.clinicorp_installment_id=t.title
    left join private.ra_claims l on l.unit_id=p_unit and l.title=t.title
    left join private.ra_records a on a.unit_id=p_unit and a.id=l.agreement and a.phase='closed'
      and a.patient_key=pu.clinicorp_patient_id and a.day between greatest(t.due+1,r.period) and today
      and (t.title=any(a.origin_ids) or ('prior:'||t.title)=any(a.origin_ids))
    where t.remaining is null
  ), discounts as (
    -- Only split a discount when the entire closed agreement is observed
    -- leaving this portfolio. No prorating across missing or open originals.
    select greatest(round((a.original-a.offered)*100),0) as cents
    from removed m join private.ra_records a on a.unit_id=p_unit and a.id=m.agreement
    group by a.id,a.original,a.offered,a.origin_ids
    having count(*)=cardinality(a.origin_ids) and sum(m.cents)=round(a.original*100)
  ), moves as (
    select t.cents,m.reason,
      not t.opening and t.due>=r.period-1 as newly_overdue,
      -- Late imports are additions to the position, not new defaults.
      (case when not t.opening and t.due<r.period-1 then t.cents else 0 end)
        + (case when t.remaining is not null then t.remaining-t.cents
                when m.reason is null then -t.cents else 0 end) as adjustment
    from titles t left join removed m on m.title=t.title
  )
  select coalesce(sum(cents) filter(where newly_overdue),0),
    coalesce(sum(cents) filter(where reason='received'),0),
    coalesce(sum(cents) filter(where reason='agreement'),0),
    coalesce((select sum(cents) from discounts),0),
    coalesce(sum(cents) filter(where reason='cancelled'),0),
    coalesce(sum(adjustment),0),bool_or(adjustment<>0)
    into r.new_cents,r.recovered_cents,r.renegotiated_cents,r.discount_cents,
      r.cancelled_cents,r.adjustment_cents,has_changes from moves;
  r.renegotiated_cents := r.renegotiated_cents-r.discount_cents;
  r.warning := nullif(concat_ws(' ',
    case when has_changes then 'Ajustes incluem diferenças de valor, entradas antigas ou saídas sem baixa comprovada.' end,
    case when r.unverified>0 then 'Títulos sem verificação ficaram fora do saldo.' end
  ),'');
  return r;
end;
$$;
revoke all on function private.arrears_measure(bigint) from public,anon,authenticated,service_role;

-- Only the database scheduler can save a position. The report itself is
-- read-only. A missed cutoff leaves an explicit gap, never a carried estimate.
create or replace function private.capture_annual_arrears()
returns void language plpgsql security invoker set search_path='' as $$
declare
  u bigint;
  r private.annual_arrears_periods;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('lyvra.annual_arrears',0)) then return; end if;
  for u in select id from public.units where is_active and code in ('sorocaba','salto_de_pirapora') loop
    r := private.arrears_measure(u);
    if r.unit_id is null then continue; end if;
    insert into private.annual_arrears_periods as old select r.*
    on conflict (unit_id,period) do update set
      as_of=r.as_of,at_cutoff=r.at_cutoff,stock=r.stock,seen=r.seen,unverified=r.unverified,
      opening_cents=r.opening_cents,new_cents=r.new_cents,recovered_cents=r.recovered_cents,
      renegotiated_cents=r.renegotiated_cents,discount_cents=r.discount_cents,
      cancelled_cents=r.cancelled_cents,adjustment_cents=r.adjustment_cents,
      closing_cents=r.closing_cents,warning=r.warning
    where old.as_of<r.as_of;
  end loop;
end;
$$;
revoke all on function private.capture_annual_arrears() from public,anon,authenticated,service_role;

select private.capture_annual_arrears();
select cron.schedule('lyvra_annual_arrears','19,49,59 * * * *','select private.capture_annual_arrears()');

create or replace function private.annual_arrears(p_year integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  today date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  active_month date := date_trunc('month',today::timestamp)::date;
  report jsonb;
begin
  if auth.uid() is null or private.can_view_management_data() is not true
     or private.current_user_operational_area() is distinct from 'management' then
    raise exception 'Inadimplência anual disponível somente para a gestão.' using errcode='42501';
  end if;
  if p_year is null or p_year not between 2026 and greatest(2027,extract(year from today)::integer) then
    raise exception 'Confira o ano do painel de inadimplência.' using errcode='22023';
  end if;
  with scope as materialized (
    select u.id,u.code from private.checkout_units() u
    where u.code in ('sorocaba','salto_de_pirapora') and private.ra_allowed(u.id) is true
  ), observations as materialized (
    select r.* from scope u join private.annual_arrears_periods r on r.unit_id=u.id
    where r.period between make_date(p_year,1,1) and make_date(p_year,12,1)
      and r.period<active_month and r.at_cutoff
    union all
    select r.* from scope u cross join lateral private.arrears_measure(u.id) r
    where p_year=extract(year from today)::integer and r.unit_id is not null
  ), reports as (
    select u.code,jsonb_agg(jsonb_build_object(
      'month',m.period,'asOf',r.as_of,'unverified',r.unverified,
      'state',case when m.period>active_month then 'future'
                   when r.as_of is null then 'missing'
                   when r.opening_cents is null then 'partial'
                   when m.period=active_month then 'live' else 'closed' end,
      'warning',case when m.period=active_month and r.as_of is null then 'Sem base verificada do Clinicorp para a unidade.'
                     when m.period<active_month and r.as_of is null then 'Sem leitura verificada na virada do mês.'
                     else r.warning end,
      'openingCents',r.opening_cents,'newCents',r.new_cents,'recoveredCents',r.recovered_cents,
      'renegotiatedCents',r.renegotiated_cents,'discountCents',r.discount_cents,
      'cancelledCents',r.cancelled_cents,'adjustmentCents',r.adjustment_cents,'closingCents',r.closing_cents
    ) order by m.period) as months
    from scope u cross join (select make_date(p_year,n,1) as period from generate_series(1,12) g(n)) m
    left join observations r on r.unit_id=u.id and r.period=m.period
    group by u.code
  )
  select jsonb_agg(jsonb_build_object('code',code,'months',months) order by (code='sorocaba') desc)
    into report from reports;
  if report is null then
    raise exception 'Nenhuma unidade disponível para o painel de inadimplência.' using errcode='42501';
  end if;
  return jsonb_build_object('year',p_year,'today',today,'readAt',statement_timestamp(),'units',report);
end;
$$;

create or replace function public.annual_arrears(p_year integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.annual_arrears(p_year)
$$;
revoke all on function public.annual_arrears(integer),private.annual_arrears(integer)
  from public,anon,authenticated,service_role;
grant execute on function public.annual_arrears(integer),private.annual_arrears(integer) to authenticated;
notify pgrst,'reload schema';
