-- Only the checkout worker writes source snapshots. No mutation to the existing financial ledger.
set local lock_timeout = '3s';
create table if not exists private.checkout_sources (
  unit_id bigint primary key references public.units(id),
  business text not null unique check(business ~ '^[1-9][0-9]{0,31}$'),
  request_id uuid, requested_month date, lease_until timestamptz, retry_at timestamptz, last_error boolean not null default false,
  refreshed_at timestamptz, enabled boolean not null default true
);
create table if not exists private.checkout_windows (
  unit_id bigint references private.checkout_sources(unit_id), period date not null, checked_at timestamptz not null,
  primary key (unit_id,period)
);
create table if not exists private.checkout_estimates (
  id uuid primary key default gen_random_uuid(),unit_id bigint not null references private.checkout_sources(unit_id),
  patient text not null, treatment text not null, plan text not null,
  patient_name text not null, approved_on date not null, notes text,
  amount_cents bigint not null check (amount_cents>=0), checkout_cents bigint not null default 0,
  active boolean not null default true, stage text not null default 'review' check (stage in ('review','open','closed')),
  contract text not null default 'unknown' check (contract in ('signed','pending','unknown')),
  revision integer not null default 1,
  unique(unit_id,patient,treatment,plan)
);
create index if not exists checkout_estimates_month on private.checkout_estimates(unit_id,approved_on);
create table if not exists private.checkout_events (
  estimate_id uuid references private.checkout_estimates(id), revision integer not null,
  actor uuid not null, changed_at timestamptz not null default now(), field text not null,
  old_value text not null, new_value text not null, primary key(estimate_id,revision)
);
create table if not exists private.checkout_contract_auth (
  singleton boolean primary key default true check(singleton), token_sha256 bytea not null check(octet_length(token_sha256)=32)
);
create table if not exists private.checkout_contracts (
  unit_id bigint references private.checkout_sources(unit_id), patient text not null,
  signed boolean not null, marked_at timestamptz not null, primary key(unit_id,patient)
);
alter table private.checkout_sources enable row level security;
alter table private.checkout_windows enable row level security;
alter table private.checkout_estimates enable row level security;
alter table private.checkout_events enable row level security;
alter table private.checkout_contracts enable row level security;
alter table private.checkout_contract_auth enable row level security;
revoke all on private.checkout_sources,private.checkout_windows,private.checkout_estimates,private.checkout_events,
  private.checkout_contract_auth,private.checkout_contracts from public,anon,authenticated,service_role;

-- The payment receiver identifies the clinic. The integration's legacy business_id can identify a different entity.
-- Pin only if all recent receipts in this unit agree. Never reassign a pre-existing unit.
insert into private.checkout_sources(unit_id,business)
select u.id,min(s.raw->>'ReceiverBusinessId') from public.units u
join public.clinicorp_payment_snapshot s on s.unit_id=u.id
where u.code in ('sorocaba','salto_de_pirapora') and u.is_active
  and s.posting_day>= (now() at time zone 'America/Sao_Paulo')::date-30
  and s.source_presence='present' and not s.cancelled
group by u.id having count(*)>=5 and count(distinct s.raw->>'ReceiverBusinessId')=1
  and count(s.raw->>'ReceiverBusinessId')=count(*)
on conflict(unit_id) do nothing;

create or replace function private.checkout_units()
returns table(id bigint, code text, name text)
language sql stable security invoker set search_path='' as $$
  select u.id, u.code::text, u.name::text from public.units u
  where u.is_active and private.has_unit_access(u.id) and exists (
    select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.is_active
      and p.operational_area is distinct from 'support' and
      (p.role in ('gestora','ceo') or (p.role='membro' and p.operational_area in ('financeiro','reminders','invoices','collections')))
  )
$$;
revoke all on function private.checkout_units() from public,anon,authenticated;

create or replace function private.get_checkout_review(p_unit_code text, p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare metadata jsonb; ids bigint[];
begin
  select jsonb_agg(jsonb_build_object('code',u.code,'name',u.name,'since',w.since,
    'updated_at',w.current_check,'last_error',coalesce(s.last_error or not s.enabled,true)) order by u.code),array_agg(u.id)
    into metadata,ids
  from private.checkout_units() u left join private.checkout_sources s on s.unit_id=u.id
  left join lateral (
    select min(period) since, max(checked_at) filter(where period=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date) current_check
    from private.checkout_windows where unit_id=u.id
  ) w on true
  where p_unit_code is null or u.code=p_unit_code;
  if ids is null then raise insufficient_privilege using message='Sem acesso aos checkouts da unidade.'; end if;
  return (with queue as materialized (
    select e.id,e.approved_on from private.checkout_estimates e where e.unit_id=any(ids)
      and e.active and e.amount_cents>e.checkout_cents
  ), page as (
    select id from queue order by approved_on desc,id limit 250 offset greatest(0,p_offset)
  )
  select jsonb_build_object('units',metadata,'total',(select count(*) from queue),'items',coalesce((
    select jsonb_agg(jsonb_build_object('id',e.id,'unit_code',u.code,'unit_name',u.name,'patient_name',e.patient_name,
      'approved_on',e.approved_on,'treatment_id',e.treatment,'amount_cents',e.amount_cents,'checkout_cents',e.checkout_cents,
      'notes',e.notes,'contract',e.contract,'nezva_signed',d.signed,'nezva_at',d.marked_at,'stage',e.stage,'revision',e.revision)
      order by e.approved_on desc,e.id)
    from page join private.checkout_estimates e using(id) join public.units u on u.id=e.unit_id
    left join private.checkout_contracts d on d.unit_id=e.unit_id and d.patient=e.patient
  ),'[]'::jsonb)));
end;
$$;
create or replace function public.get_checkout_review(p_unit_code text,p_offset integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.get_checkout_review(p_unit_code,p_offset)
$$;

create or replace function private.record_checkout_review(p_id uuid,p_revision integer,p_field text,p_value text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.checkout_estimates; prev text;
begin
  if p_value is null or p_field is null or not (
    (p_field='stage' and p_value in ('review','open','closed')) or
    (p_field='contract' and p_value in ('signed','pending','unknown'))
  ) then raise invalid_parameter_value using message='Marcação inválida.'; end if;
  select e.* into r from private.checkout_estimates e join private.checkout_units() u on u.id=e.unit_id
    where e.id=p_id and e.active and e.amount_cents>e.checkout_cents for update of e;
  if not found then raise insufficient_privilege using message='Checkout indisponível para conferência.'; end if;
  if r.revision is distinct from p_revision then raise serialization_failure using message='Atualize a lista antes de confirmar.'; end if;
  prev:=case p_field when 'stage' then r.stage else r.contract end;
  if prev<>p_value then
    update private.checkout_estimates set stage=case when p_field='stage' then p_value else stage end,
      contract=case when p_field='contract' then p_value else contract end, revision=revision+1 where id=p_id;
    insert into private.checkout_events(estimate_id,revision,actor,field,old_value,new_value)
      values (p_id,r.revision+1,auth.uid(),p_field,prev,p_value);
  end if;
  return jsonb_build_object('ok',true);
end;
$$;
create or replace function public.record_checkout_review(p_id uuid,p_revision integer,p_field text,p_value text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.record_checkout_review(p_id,p_revision,p_field,p_value)
$$;
revoke all on function public.get_checkout_review(text,integer),private.get_checkout_review(text,integer),
  public.record_checkout_review(uuid,integer,text,text),private.record_checkout_review(uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.get_checkout_review(text,integer),private.get_checkout_review(text,integer),
  public.record_checkout_review(uuid,integer,text,text),private.record_checkout_review(uuid,integer,text,text) to authenticated;

-- Source routines run only under service_role. The next month to backfill follows the earliest complete month.
create or replace function private.claim_checkout_window(p_unit_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s private.checkout_sources; start_on date; today date:=(now() at time zone 'America/Sao_Paulo')::date;
  curr date:=date_trunc('month',today)::date; token uuid:=gen_random_uuid();
begin
  select a.* into s from private.checkout_sources a join public.units u on u.id=a.unit_id
    where u.is_active and u.code=p_unit_code and a.enabled
      and coalesce(a.lease_until,'-infinity')<now() and coalesce(a.retry_at,'-infinity')<now()
      and exists(select 1 from private.clinicorp_sync_control where singleton and enabled)
      and not exists(select 1 from private.clinicorp_sync_unit_limits l where l.unit_id=a.unit_id and
        (l.reminder_source_reserved_until>now() or (l.next_source_at>now() and l.consecutive_failures>0)))
    for update of a skip locked;
  if not found then return null; end if;
  select m.period into start_on from (
    select d::date as period from generate_series(curr::timestamp,timestamp '2016-01-01',interval '-1 month') d
  ) m left join private.checkout_windows w on w.unit_id=s.unit_id and w.period=m.period
  where w.checked_at is null or w.checked_at < now() - case
    when m.period=curr then interval '15 minutes'
    when m.period=(curr-interval '1 month')::date then interval '3 hours'
    else interval '24 hours' end
  order by (m.period=curr) desc, w.checked_at nulls first,m.period desc limit 1;
  if start_on is null then return null; end if;
  update private.checkout_sources set request_id=token,requested_month=start_on,lease_until=now()+interval '90 seconds' where unit_id=s.unit_id;
  return jsonb_build_object('unit',s.unit_id,'business',s.business,'token',token,'start',start_on,
    'end',least(today,(start_on+interval '1 month')::date-1));
end;
$$;
create or replace function public.claim_checkout_window(p_unit_code text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.claim_checkout_window(p_unit_code)
$$;

create or replace function private.apply_checkout_window(p_token uuid,p_start date,p_rows jsonb,p_retry integer)
returns integer language plpgsql security definer set search_path='' as $$
declare
  src private.checkout_sources; received integer; next_month date:=(p_start+interval '1 month')::date;
begin
  select * into src from private.checkout_sources where request_id=p_token and requested_month=p_start and lease_until>now() and enabled for update;
  if not found then raise invalid_parameter_value using message='Janela de consulta vencida.'; end if;
  if p_rows is null then
    update private.checkout_sources set request_id=null,lease_until=null,last_error=true,
      retry_at=now()+make_interval(secs=>greatest(120,least(604800,p_retry))) where unit_id=src.unit_id;
    return -1;
  end if;
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>5000 or p_start is null
    or extract(day from p_start)<>1 or exists (
      select 1 from jsonb_array_elements(p_rows) x where (x->>'business') is distinct from src.business
        or (x->>'approved')::date not between p_start and next_month-1
        or coalesce(x->>'patient','') !~ '^[1-9][0-9]{0,31}$' or coalesce(x->>'plan','') !~ '^[1-9][0-9]{0,31}$'
        or coalesce(x->>'treatment','') !~ '^[1-9][0-9]{0,31}$'
    ) then raise invalid_parameter_value using message='Lote de orçamentos inválido.'; end if;
  -- A previously populated month vanishing entirely may signal an upstream error.
  if jsonb_array_length(p_rows)=0 and exists (
    select 1 from private.checkout_estimates where unit_id=src.unit_id and active and approved_on>=p_start and approved_on<next_month
  ) then raise invalid_parameter_value using message='Mês sem dados após leitura com orçamentos.'; end if;

  insert into private.checkout_estimates as e(unit_id,patient,treatment,plan,patient_name,approved_on,notes,amount_cents)
  select src.unit_id,x.patient,x.treatment,x.plan,x.name,x.approved,x.notes,x.cents
    from jsonb_to_recordset(p_rows) x(patient text,treatment text,plan text,name text,approved date,notes text,cents bigint)
  on conflict(unit_id,patient,treatment,plan) do update
    set patient_name=excluded.patient_name,approved_on=excluded.approved_on,notes=excluded.notes,
        amount_cents=excluded.amount_cents,active=true,revision=e.revision+1,
        stage=case when e.amount_cents<>excluded.amount_cents or not e.active then 'review' else e.stage end
    where (e.patient_name,e.approved_on,e.notes,e.amount_cents,e.active) is distinct from
      (excluded.patient_name,excluded.approved_on,excluded.notes,excluded.amount_cents,true);
  received:=jsonb_array_length(p_rows);
  update private.checkout_estimates e set active=false,revision=revision+1
    where unit_id=src.unit_id and active and approved_on>=p_start and approved_on<next_month
      and not exists(select 1 from jsonb_to_recordset(p_rows) x(patient text,treatment text,plan text)
        where (x.patient,x.treatment,x.plan)=(e.patient,e.treatment,e.plan));

  -- One approved plan per treatment. A newly approved revision supersedes any earlier month,
  -- even if the older period has not been refreshed yet.
  update private.checkout_estimates e set active=false,revision=revision+1
    where e.unit_id=src.unit_id and e.active and exists(
      select 1 from private.checkout_estimates newer where newer.unit_id=e.unit_id and newer.active
        and newer.patient=e.patient and newer.treatment=e.treatment and newer.approved_on>e.approved_on
    );

  -- Re-evaluate both the selected month and any earlier budget whose postings changed.
  -- A future boleto can already have checkout. Receipt/payment flags do not enter this calculation.
  with changed as materialized (
    select distinct a.clinicorp_patient_id patient from public.clinicorp_payment_snapshot a
      where a.unit_id=src.unit_id and src.refreshed_at is not null and
        (a.last_seen_at>=src.refreshed_at-interval '2 minutes' or a.source_presence_checked_at>=src.refreshed_at-interval '2 minutes')
  ), budgets as materialized (
    select e.id,e.patient,e.treatment from private.checkout_estimates e
    where e.unit_id=src.unit_id and e.active and (e.approved_on between p_start and next_month-1 or
      e.patient in (select patient from changed))
  ), totals as (
    select b.id,coalesce(d.cents,0) cents from budgets b
    left join lateral (
      select sum(round(100*a.amount))::bigint cents from public.clinicorp_payment_snapshot a
      where a.unit_id=src.unit_id and a.clinicorp_patient_id=b.patient
        and a.source_presence='present' and not a.cancelled and a.amount>0
        and a.raw->>'TreatmentId'=b.treatment and a.raw->>'ReceiverBusinessId'=src.business
        and coalesce(a.raw->>'CancelInstallment','')<>'X'
        and a.raw->>'PaymentHeaderId' ~ '^[1-9][0-9]*$'
        and a.raw->>'CheckOutDate' ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}'
    ) d on true
  )
  update private.checkout_estimates e set checkout_cents=t.cents,revision=revision+1,
    stage=case when t.cents>=e.amount_cents or e.checkout_cents>=e.amount_cents then 'review' else e.stage end
    from totals t where t.id=e.id and t.cents<>e.checkout_cents;
  insert into private.checkout_windows(unit_id,period,checked_at) values(src.unit_id,p_start,now())
    on conflict(unit_id,period) do update set checked_at=excluded.checked_at;
  update private.checkout_sources set refreshed_at=now(),request_id=null,lease_until=null,last_error=false,retry_at=null
    where unit_id=src.unit_id;
  return received;
end;
$$;
create or replace function public.apply_checkout_window(p_token uuid,p_start date,p_rows jsonb,p_retry integer)
returns integer language sql security invoker set search_path='' as $$
  select private.apply_checkout_window(p_token,p_start,p_rows,p_retry)
$$;

-- Receive only a patient-level signature flag from NEZVA. Never assert the signature of a particular estimate.
create or replace function private.receive_checkout_contracts(p_key text,p_rows jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' or not exists (
    select 1 from private.checkout_contract_auth where singleton and token_sha256=sha256(convert_to(p_key,'UTF8'))
  ) then raise insufficient_privilege using message='Credencial inválida.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 250
     or exists(select 1 from jsonb_array_elements(p_rows) d where coalesce(d->>'key','') !~ '^[a-f0-9]{64}$'
       or jsonb_typeof(d->'signed') is distinct from 'boolean' or d->>'at' is null or (d->>'at')::timestamptz>now()+interval '5 minutes')
    then raise invalid_parameter_value using message='Lote de documentos inválido.'; end if;
  with patients as materialized (
    select distinct e.unit_id,e.patient,s.business from private.checkout_estimates e
      join private.checkout_sources s on s.unit_id=e.unit_id
    where e.active and e.checkout_cents<e.amount_cents and s.enabled
  )
  insert into private.checkout_contracts as c(unit_id,patient,signed,marked_at)
  select p.unit_id,p.patient,d.signed,d.at from patients p
    join jsonb_to_recordset(p_rows) d(key text,signed boolean,at timestamptz)
    on d.key=encode(sha256(convert_to(p_key||':'||p.business||':'||p.patient,'UTF8')),'hex')
  on conflict(unit_id,patient) do update set signed=excluded.signed,marked_at=excluded.marked_at
    where c.marked_at<excluded.marked_at;
  get diagnostics n=row_count;
  return n;
end;
$$;
create or replace function public.receive_checkout_contracts(p_key text,p_rows jsonb)
returns integer language sql security invoker set search_path='' as $$
  select private.receive_checkout_contracts(p_key,p_rows)
$$;
revoke all on function public.claim_checkout_window(text),private.claim_checkout_window(text),
  public.apply_checkout_window(uuid,date,jsonb,integer),private.apply_checkout_window(uuid,date,jsonb,integer),
  public.receive_checkout_contracts(text,jsonb),private.receive_checkout_contracts(text,jsonb) from public,anon,authenticated;
grant execute on function public.claim_checkout_window(text),private.claim_checkout_window(text),
  public.apply_checkout_window(uuid,date,jsonb,integer),private.apply_checkout_window(uuid,date,jsonb,integer),
  public.receive_checkout_contracts(text,jsonb),private.receive_checkout_contracts(text,jsonb) to service_role;
