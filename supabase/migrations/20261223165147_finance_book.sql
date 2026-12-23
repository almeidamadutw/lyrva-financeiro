create or replace function private.valid_month_book(doc jsonb, first_day date, last_day date)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  keys text[] := array['salesCents','inCents','outCents','forecastInCents','forecastOutCents','methods','days','expenses'];
  valid boolean;
  income numeric;
  outflow numeric;
  expenses numeric;
begin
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

-- One immutable revision per review. Values in cents, independent for each unit.
set local lock_timeout = '3s';
create table if not exists private.month_basis (
  unit_id bigint not null references public.units(id), period date not null check (extract(day from period)=1),
  revision integer not null check(revision>0), actor uuid not null, recorded_at timestamptz not null default clock_timestamp(),
  opening_cents bigint, revenue_cents bigint check(revenue_cents>=0),
  extra_cents bigint not null check(extra_cents>=0), excluded_cents bigint not null check(excluded_cents>=0),
  note text check(char_length(note)<=400), primary key(unit_id,period,revision)
);
alter table private.month_basis enable row level security;
revoke all on private.month_basis from public,anon,authenticated,service_role;

-- Cash is grouped on posting date. The management result follows the expense
-- competence even when a bill was paid later. Never add the patient ledger,
-- professional pay or termination balances to Clinicorp's totals a second time.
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
    'failed',a.last_error is not null,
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

create or replace function private.set_month_basis(
  p_unit_code text,p_month date,p_revision integer,p_opening bigint,p_revenue bigint,p_extra bigint,p_excluded bigint,p_note text
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  u bigint; rev integer; cost bigint;
  reason text:=nullif(btrim(regexp_replace(p_note,'[[:space:]]+',' ','g')),'');
begin
  select a.id into u from private.checkout_units() a where a.code=p_unit_code;
  if auth.uid() is null or u is null or private.can_view_management_data() is not true or private.ra_allowed(u) is not true then
    raise exception 'Somente gestão da unidade.' using errcode='42501';
  end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month)<>1 or p_month<date '2026-01-01'
    or p_month>(now() at time zone 'America/Sao_Paulo')::date or p_revision is null or p_revision<0
    or p_extra is null or p_excluded is null or least(p_revenue,p_extra,p_excluded)<0 or p_opening < -99999999999
    or greatest(p_opening,p_revenue,p_extra,p_excluded)>99999999999
    or char_length(reason)>400 or ((p_extra>0 or p_excluded>0) and reason is null) then
    raise exception 'Confira os valores e justifique os ajustes.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('lyvra.monthly:'||u||':'||(p_month-date '2026-01-01'),0));
  if (select e.action from private.monthly_closing_events e where e.unit_id=u and e.period=p_month
      order by e.revision desc limit 1)='close' then
    raise exception 'Reabra o mês antes de alterar a base.' using errcode='22023';
  end if;
  select coalesce(max(revision),0) into rev from private.month_basis where unit_id=u and period=p_month;
  if rev<>p_revision then raise exception 'Dados alterados. Atualize a consulta.' using errcode='40001'; end if;
  cost:=(private.mc_finance(u,p_month,true)#>>'{basis,expenseCents}')::bigint;
  if p_excluded>cost then raise exception 'O valor excluído supera as despesas.' using errcode='22023'; end if;
  insert into private.month_basis(unit_id,period,revision,actor,opening_cents,revenue_cents,extra_cents,excluded_cents,note)
  values(u,p_month,rev+1,auth.uid(),p_opening,p_revenue,p_extra,p_excluded,reason);
  return true;
end;
$$;
create or replace function public.set_month_basis(
  p_unit_code text,p_month date,p_revision integer,p_opening bigint,p_revenue bigint,p_extra bigint,p_excluded bigint,p_note text
) returns boolean language sql volatile security invoker set search_path='' as $$
  select private.set_month_basis(p_unit_code,p_month,p_revision,p_opening,p_revenue,p_extra,p_excluded,p_note)
$$;
revoke all on function private.set_month_basis(text,date,integer,bigint,bigint,bigint,bigint,text),
  public.set_month_basis(text,date,integer,bigint,bigint,bigint,bigint,text) from public,anon,authenticated,service_role;
grant execute on function private.set_month_basis(text,date,integer,bigint,bigint,bigint,bigint,text),
  public.set_month_basis(text,date,integer,bigint,bigint,bigint,bigint,text) to authenticated;

-- Only the server computes book values. The client preview is used exclusively
-- to reject a confirmation made after the figures or the revision changed.
create or replace function private.monthly_closing(
  p_unit_code text, p_month date, p_action text, p_revision integer, p_preview jsonb, p_note text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  u bigint;
  next_month date;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  manager boolean := private.can_view_management_data() is true;
  actor text;
  rev integer;
  closed boolean;
  live jsonb;
  events jsonb;
  blocked text[] := '{}';
  reason text := nullif(btrim(regexp_replace(p_note,'[[:space:]]+',' ','g')),'');
begin
  select a.id into u from private.checkout_units() a where a.code=p_unit_code;
  if uid is null or u is null or private.ra_allowed(u) is not true then
    raise exception 'Sem acesso ao fechamento desta unidade.' using errcode='42501';
  end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month)<>1 or p_month<date '2026-01-01'
     or p_month>today or p_action is null or p_action not in ('read','close','reopen') then
    raise exception 'Confira a competência e a operação.' using errcode='22023';
  end if;
  next_month := (p_month + interval '1 month')::date;
  if p_action<>'read' then
    if not manager then
      raise exception 'Somente a gestão da unidade pode fechar e reabrir.' using errcode='42501';
    end if;
    if char_length(reason)>400 or (p_action='reopen' and reason is null) then
      raise exception 'Confira a justificativa de até 400 caracteres.' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('lyvra.monthly:'||u||':'||(p_month-date '2026-01-01'),0));
  end if;
  select coalesce(max(e.revision),0) into rev from private.monthly_closing_events e
    where e.unit_id=u and e.period=p_month;
  closed := rev%2=1;
  if p_action<>'read' and (rev is distinct from p_revision or (p_action='reopen')<>closed) then
    raise exception 'O fechamento mudou. Atualize a prévia.' using errcode='40001';
  end if;

  -- One statement gives all amounts the same database snapshot.
  select private.mc_operations(u,p_month,next_month) || jsonb_build_object(
    'finance',private.mc_finance(u,p_month,manager),
    'receipts',private.mc_receipts(u,p_month,next_month),
    'collections',private.mc_collections(u,p_month,next_month)) into live;

  if next_month>today then blocked:=array_append(blocked,'month'); end if;
  if jsonb_typeof(live#>'{finance,source}') is distinct from 'object'
    or (live#>>'{finance,failed}')::boolean is not false or live#>>'{finance,checkedAt}' is null
    or (live#>>'{finance,throughDay}')::date is distinct from least(today,next_month-1) then
    blocked:=array_append(blocked,'finance');
  end if;
  if (live#>>'{receipts,coveredDays}')::int is distinct from least(today+1,next_month)-p_month then
    blocked:=array_append(blocked,'coverage');
  end if;
  if (live#>>'{receipts,uncertainCount}')::int is distinct from 0 then
    blocked:=array_append(blocked,'receipts');
  end if;
  if live#>>'{checkouts,checkedAt}' is null or
    (next_month<=today and (live#>>'{checkouts,checkedAt}')::timestamptz < (next_month::timestamp at time zone 'America/Sao_Paulo'))
    or (live#>>'{checkouts,syncError}')::boolean is not false then
    blocked:=array_append(blocked,'checkouts');
  end if;
  if exists(select 1 from unnest(array['invoices','attendance','terminations','receipts','collections']) k
    where jsonb_typeof(live->k) is distinct from 'object') then
    blocked:=array_append(blocked,'access');
  end if;
  if p_action='close' then
    if cardinality(blocked)>0 then
      raise exception 'Confira a competência e as pendências das fontes.' using errcode='22023';
    end if;
    if (p_preview #- '{receipts,lastSyncAt}' #- '{checkouts,checkedAt}' #- '{finance,checkedAt}') is distinct from
       (live #- '{receipts,lastSyncAt}' #- '{checkouts,checkedAt}' #- '{finance,checkedAt}') then
      raise exception 'Os valores mudaram. Atualize e confira novamente.' using errcode='40001';
    end if;
  end if;
  if p_action<>'read' then
    select coalesce(nullif(btrim(p.full_name),''),'Gestão') into actor from public.profiles p where p.user_id=uid;
    rev:=rev+1;
    insert into private.monthly_closing_events(unit_id,period,revision,action,actor_id,actor_name,note,report)
      values(u,p_month,rev,p_action,uid,actor,reason,case when p_action='close' then live end);
  end if;

  -- Reapply today's permissions even to figures saved by the CEO. Management
  -- notes are restricted to management and never included in a member's export.
  select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'at',e.recorded_at,
    'revision',e.revision,'actor',e.actor_name,'note',case when manager then e.note end,
    'report',case when e.report is not null then (case when not manager and jsonb_typeof(e.report->'finance')='object'
        then jsonb_set(e.report,'{finance,basis}','null'::jsonb) else e.report end) || jsonb_build_object(
      'attendance',case when jsonb_typeof(live->'attendance')='object' then e.report->'attendance' end,
      'invoices',case when jsonb_typeof(live->'invoices')='object' then e.report->'invoices' end,
      'terminations',case when jsonb_typeof(live->'terminations')='object' then e.report->'terminations' end)
    end) order by e.revision desc),'[]'::jsonb) into events
  from private.monthly_closing_events e where e.unit_id=u and e.period=p_month and e.revision<=rev;
  return jsonb_build_object('unit',p_unit_code,'month',p_month,'canClose',manager,
    'revision',rev,'live',live,'history',events,'blocked',blocked,'readAt',statement_timestamp());
end;
$$;

notify pgrst,'reload schema';
