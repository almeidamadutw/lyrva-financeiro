-- Conflicting totals are available for comparison. The month remains
-- blocked through the existing finance.failed check in private.monthly_closing.
set local lock_timeout = '3s';
create or replace function private.valid_month_book(doc jsonb, first_day date, last_day date)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  keys text[] := array['salesCents','inCents','outCents','forecastInCents','forecastOutCents','methods','days','expenses'];
  valid boolean;
  income numeric;
  outflow numeric;
  expenses numeric;
begin
  if doc ? 'incomeReview' then
    if jsonb_typeof(doc->'incomeReview') is distinct from 'object'
      or not ((doc->'incomeReview') ?& array['summaryCents','flowCents'])
      or (doc->'incomeReview') - array['summaryCents','flowCents'] <> '{}'::jsonb
      or exists (select from jsonb_each(doc->'incomeReview') x
        where x.value::text !~ '^[0-9]{1,16}$' or x.value > '9007199254740991'::jsonb)
      or doc#>'{incomeReview,summaryCents}' = doc#>'{incomeReview,flowCents}'
      or doc->'inCents' not in (doc#>'{incomeReview,summaryCents}',doc#>'{incomeReview,flowCents}')
      then return false; end if;
    doc:=doc-'incomeReview';
  end if;
  -- A flag can explain a reconciled difference without retaining another account's data.
  if doc ? 'excludedAccount' then
    if doc->'excludedAccount' is distinct from 'true'::jsonb then return false; end if;
    doc:=doc-'excludedAccount';
  end if;
  if jsonb_typeof(doc) is distinct from 'object' or not (doc ?& keys) or doc - keys <> '{}'::jsonb
    or jsonb_typeof(doc->'methods') <> 'object'
    or jsonb_typeof(doc->'days') <> 'array' or jsonb_typeof(doc->'expenses') <> 'array'
    or jsonb_array_length(doc->'days') > 31 or jsonb_array_length(doc->'expenses') > 10000
    then return false; end if;
  if exists (
    select from jsonb_each(doc - array['methods','days','expenses']) x
    where x.value::text !~ '^[0-9]{1,16}$' or x.value > '9007199254740991'::jsonb
  ) or exists (
    select from jsonb_each(doc->'methods') x
    where x.key not in ('cash','bank_slip','credit_card','debit_card','check','transfer','health_insurance')
      or (x.value <> 'null'::jsonb and
        (x.value::text !~ '^[0-9]{1,16}$' or x.value > '9007199254740991'::jsonb))
  ) then return false; end if;

  select count(*) = count(distinct d->>'day') and coalesce(bool_and((
      d - array['day','inCents','outCents'] = '{}'::jsonb
      and (d->>'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and (d->>'day')::date between first_day and last_day
      and (d->'inCents')::text ~ '^[0-9]{1,16}$' and (d->'outCents')::text ~ '^[0-9]{1,16}$'
    ) is true), true), coalesce(sum((d->>'inCents')::numeric),0), coalesce(sum((d->>'outCents')::numeric),0)
  into valid, income, outflow from jsonb_array_elements(doc->'days') d;
  if not valid or income <> (doc->>'inCents')::numeric or outflow <> (doc->>'outCents')::numeric
    then return false; end if;
  select coalesce(bool_and((
      e - array['day','category','competence','cents'] = '{}'::jsonb
      and (e->>'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and (e->>'day')::date between first_day and last_day
      and jsonb_typeof(e->'category') = 'string' and char_length(btrim(e->>'category')) between 1 and 120
      and (e->>'category') !~ '[[:cntrl:]]'
      and (e->'competence' = 'null'::jsonb or ((e->>'competence') ~ '^[0-9]{4}-[0-9]{2}-01$'
        and (e->>'competence')::date is not null))
      and (e->'cents')::text ~ '^[0-9]{1,16}$'
    ) is true), true), coalesce(sum((e->>'cents')::numeric),0)
  into valid, expenses from jsonb_array_elements(doc->'expenses') e;
  return valid and expenses = outflow;
exception when data_exception then
  return false;
end;
$$;
revoke all on function private.valid_month_book(jsonb,date,date) from public, anon, authenticated, service_role;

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
    'failed',a.last_error is not null or coalesce(a.payload ? 'incomeReview', false),
    'basis',case when p_manager then jsonb_build_object(
      'periods',(select count(*) from windows w where w.payload is not null and w.checked_at is not null
        and w.last_error is null and w.through_day>=least((w.period+interval '1 month')::date-1,(now() at time zone 'America/Sao_Paulo')::date)),
      'expected',((extract(year from now() at time zone 'America/Sao_Paulo')::int-2026)*12+
        extract(month from now() at time zone 'America/Sao_Paulo')::int),
      'expenseCents',c.expenses,'undatedCents',c.undated,'revision',coalesce(s.revision,0),
      'openingCents',s.opening_cents,'revenueCents',s.revenue_cents,'extraCostsCents',coalesce(s.extra_cents,0),
      'excludedCents',coalesce(s.excluded_cents,0),'note',s.note) end)
  from costs c left join active a on true left join settings s on true
$$;
revoke all on function private.mc_finance(bigint,date,boolean) from public,anon,authenticated,service_role;
