-- Salto de Pirapora uses its own lock, credentials on the worker, recovery
-- state, single-use tokens and monthly snapshots. Do not copy data or grants.
-- The scheduler and the collector stay off until the pilot is authorized.
create table if not exists private.salto_xlsx_state (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  latest text not null default 'disabled',
  last_success timestamptz,
  failures integer not null default 0 check (failures between 0 and 3),
  startup_failures smallint not null default 0 check (startup_failures between 0 and 4),
  history jsonb not null default '[]'::jsonb,
  day date, request_id bigint, requested_at timestamptz, completed_at timestamptz,
  next_try timestamptz, expires_at timestamptz,
  token_hash bytea check (octet_length(token_hash)=32),
  ticket_hash bytea check (octet_length(ticket_hash)=32),
  check (num_nonnulls(token_hash,ticket_hash)=case when expires_at is null then 0 else 1 end)
);
create table if not exists private.salto_xlsx_reports (
  period date primary key check (extract(day from period)=1),
  captured_at timestamptz not null,
  items jsonb not null check (jsonb_array_length(items) between 1 and 1000),
  open_cents bigint not null check (open_cents>0),
  paid_cents bigint not null check (paid_cents>=0),
  total_cents bigint not null check (total_cents=open_cents+paid_cents),
  paid_count integer not null check (paid_count between 0 and 1000-jsonb_array_length(items)),
  missing_suppliers integer not null check (missing_suppliers between 0 and jsonb_array_length(items))
);
alter table private.salto_xlsx_state enable row level security;
alter table private.salto_xlsx_reports enable row level security;
revoke all on private.salto_xlsx_state,private.salto_xlsx_reports from public,anon,authenticated,service_role;
insert into private.salto_xlsx_state default values on conflict (singleton) do nothing;

-- Called with the singleton locked by dispatch, claim or finish. Never enable a
-- stopped worker or infer permission to retry from a log or HTTP response.
create or replace function private.end_salto_xlsx(p_status text)
returns void language plpgsql security invoker set search_path='' as $$
declare
  ts timestamptz := clock_timestamp();
  current_run private.salto_xlsx_state;
  probe boolean;
  retry_start boolean;
  delay_minutes integer;
begin
  select * into strict current_run from private.salto_xlsx_state where singleton for update;
  probe := current_run.latest in ('probe_queued','probe_running');
  retry_start := current_run.enabled and current_run.failures < 3
    and current_run.latest = 'queued' and current_run.ticket_hash is null
    and current_run.requested_at is not null and p_status in ('timeout','unavailable');
  -- Timeout is detected on a later tick. Count from the original dispatch
  -- minute so detection itself doesn't add another interval to every retry.
  if retry_start then
    delay_minutes := (array[10,20,40,60])[least(current_run.startup_failures + 1,4)];
  end if;
  update private.salto_xlsx_state s set
    latest=p_status, completed_at=ts, expires_at=null, token_hash=null, ticket_hash=null,
    startup_failures=case when probe then s.startup_failures
      when retry_start then least(s.startup_failures+1,4) else 0 end,
    next_try=case when retry_start
      then date_trunc('minute',s.requested_at) + make_interval(mins=>delay_minutes)
      else s.next_try end,
    failures=case when probe or retry_start then s.failures
      when p_status='success' then 0 else least(s.failures+1,3) end,
    last_success=case when not probe and p_status='success' then ts else s.last_success end,
    enabled=not probe and s.enabled
      and p_status not in ('credentials_missing','login_required','wrong_unit','authentication_failed','challenge')
      and (retry_start or p_status='success' or s.failures<2),
    history=jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'at',ts,'status',p_status,'probe',probe,'phase',s.latest,'retry_minutes',delay_minutes))) ||
      coalesce((select jsonb_agg(h.value order by h.ordinality)
        from jsonb_array_elements(s.history) with ordinality h where h.ordinality<=9),'[]'::jsonb)
    where s.singleton;
end;
$$;

-- Only an explicit administrative call may probe the disabled worker.
-- Cron never passes true. Probes share the same lock and expiry but never
-- change the capture cooldown, failure counter, or successful position.
create or replace function private.dispatch_salto_xlsx(p_probe boolean default false)
returns bigint language plpgsql security invoker set search_path='' as $$
declare
  s private.salto_xlsx_state;
  ts timestamptz; current_sp date; token text; job bigint;
begin
  select * into s from private.salto_xlsx_state where singleton for update skip locked;
  if not found then return null; end if;
  ts:=clock_timestamp();
  current_sp:=(ts at time zone 'America/Sao_Paulo')::date;
  if s.expires_at is not null then
    if s.expires_at>ts and s.day=current_sp then return null; end if;
    perform private.end_salto_xlsx('timeout');
    select * into s from private.salto_xlsx_state where singleton;
  end if;
  if p_probe is null or p_probe=s.enabled
     or (not p_probe and (s.failures>=3 or s.next_try>ts))
     or not exists(select 1 from public.units where code='salto_de_pirapora' and is_active)
    then return null; end if;

  -- Enqueue failures use the same backoff as a request that expires before claim.
  update private.salto_xlsx_state set requested_at=ts,
    latest=case when p_probe then 'probe_queued' else 'queued' end,
    next_try=case when p_probe then next_try else ts+interval '55 minutes' end,
    day=current_sp, request_id=null, completed_at=null where singleton;
  begin
    token:=encode(extensions.gen_random_bytes(32),'hex');
    job:=net.http_post(
      url:='https://lyvrafinanceiro.com.br/api/clinicorp/salto',
      headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||token),
      body:='{}'::jsonb, timeout_milliseconds:=200000
    );
    if job is null then raise exception 'Queue unavailable'; end if;
    update private.salto_xlsx_state set request_id=job,
      token_hash=sha256(convert_to(token,'UTF8')), expires_at=ts+interval '8 minutes' where singleton;
  exception when others then
    perform private.end_salto_xlsx('unavailable');
    return null;
  end;
  return job;
end;
$$;

-- A trusted Edge Function verifies the workload before using service_role.
-- A dispatch token is never sufficient by itself, even if visible in pg_net.
-- It can be redeemed once for a fresh, independent ticket and the permitted day.
create or replace function public.claim_salto_xlsx(p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s private.salto_xlsx_state;
  ts timestamptz; ticket text;
begin
  if p_token is null or p_token!~'^[0-9a-f]{64}$' then return null; end if;
  select * into s from private.salto_xlsx_state
    where singleton and token_hash=sha256(convert_to(p_token,'UTF8')) for update;
  if not found then return null; end if;
  ts:=clock_timestamp();
  if s.latest<>(case when s.enabled then 'queued' else 'probe_queued' end)
     or s.expires_at<=ts or s.day is distinct from (ts at time zone 'America/Sao_Paulo')::date then
    perform private.end_salto_xlsx('timeout');
    return null;
  end if;
  if not exists(select 1 from public.units where code='salto_de_pirapora' and is_active) then
    perform private.end_salto_xlsx('wrong_unit');
    return null;
  end if;
  ticket:=encode(extensions.gen_random_bytes(32),'hex');
  update private.salto_xlsx_state set
    latest=case when s.enabled then 'running' else 'probe_running' end, token_hash=null,
    ticket_hash=sha256(convert_to(ticket,'UTF8')) where singleton;
  return jsonb_build_object('ticket',ticket,'day',to_char(s.day,'YYYY-MM-DD'))
    || case when s.enabled then '{}'::jsonb else '{"probe":true}'::jsonb end;
end;
$$;

create or replace function public.finish_salto_xlsx(p_ticket text,p_result jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  s private.salto_xlsx_state;
  ts timestamptz; first_day date; err text;
begin
  if p_ticket is null or p_ticket!~'^[0-9a-f]{64}$' then return false; end if;
  select * into s from private.salto_xlsx_state
    where singleton and ticket_hash=sha256(convert_to(p_ticket,'UTF8')) for update;
  if not found then return false; end if;
  ts:=clock_timestamp();
  if s.latest<>(case when s.enabled then 'running' else 'probe_running' end)
     or s.expires_at<=ts or s.day is distinct from (ts at time zone 'America/Sao_Paulo')::date then
    perform private.end_salto_xlsx('timeout');
    return false;
  end if;
  if not exists(select 1 from public.units where code='salto_de_pirapora' and is_active) then
    perform private.end_salto_xlsx('wrong_unit');
    return false;
  end if;
  if s.latest='probe_running' then
    err:=p_result->>'probe';
    if err in ('ready','credentials_missing','unavailable') and p_result=jsonb_build_object('probe',err) then
      perform private.end_salto_xlsx(err);
      return true;
    end if;
    perform private.end_salto_xlsx('unavailable');
    return false;
  end if;
  err:=p_result->>'error';
  if err in ('credentials_missing','login_required','wrong_unit','authentication_failed','challenge',
      'invalid_report','collection_failed','wrong_total','timeout','unavailable')
    and p_result=jsonb_build_object('error',err) then
    perform private.end_salto_xlsx(err);
    return true;
  end if;
  first_day:=s.day-extract(day from s.day)::integer+1;
  -- Pure validator shared by both workers. It inspects only the input
  -- document and month, never another unit's tables.
  if private.valid_sorocaba_xlsx(p_result,first_day) is not true then
    perform private.end_salto_xlsx('invalid_report');
    return false;
  end if;
  insert into private.salto_xlsx_reports
    (period,captured_at,items,open_cents,paid_cents,total_cents,paid_count,missing_suppliers)
  values (first_day,ts,p_result->'items',(p_result->>'openCents')::bigint,(p_result->>'paidCents')::bigint,
    (p_result->>'totalCents')::bigint,(p_result->>'paidCount')::integer,(p_result->>'missingSuppliers')::integer)
  on conflict (period) do update set captured_at=excluded.captured_at,items=excluded.items,
    open_cents=excluded.open_cents,paid_cents=excluded.paid_cents,total_cents=excluded.total_cents,
    paid_count=excluded.paid_count,missing_suppliers=excluded.missing_suppliers;
  perform private.end_salto_xlsx('success');
  return true;
end;
$$;

-- Only the Hub bridge calls this after validating the support flag with the
-- Hub. No client-supplied role, beta flag, unit, date or native JWT is trusted.
create or replace function public.get_salto_payables_beta(
  p_subject uuid, p_session uuid, p_token text
) returns jsonb language plpgsql stable security definer
set search_path = '' set timezone = 'UTC' as $$
declare
  ts timestamptz := statement_timestamp();
  today_sp date := (ts at time zone 'America/Sao_Paulo')::date;
  first_day date := today_sp - extract(day from today_sp)::integer + 1;
  snapshot jsonb;
  captured timestamptz;
  result jsonb;
begin
  -- Require the same live native session just introspected by the bridge.
  -- The user's operational units must still match the live grant. Only the
  -- server bridge verifies global Hub support, independently of those units.
  -- This beta report always reads Salto de Pirapora and requires that unit to be active.
  if not exists (
    select 1 from private.lyvra_hub_sessions h
    join auth.sessions a on a.id = h.session_id and a.user_id = h.subject
    join public.profiles p on p.user_id = h.subject
    where h.subject = p_subject and h.session_id = p_session and h.token_hash = p_token
      and h.revoked_at is null and h.expires_at > ts and h.lease_until > ts
      and (a.not_after is null or a.not_after > ts)
      and p.is_active and p.role = h.role and p.operational_area = h.area
      and cardinality(h.units) > 0 and private.lyvra_hub_profile_units(h.subject) = h.units
      and exists (select 1 from public.units u where u.code = 'salto_de_pirapora' and u.is_active)
  ) then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  -- The latest attempt and last valid position are independent. Never use a
  -- previous month's report as the current position after rollover in São Paulo.
  select r.captured_at, jsonb_build_object(
    'items', r.items, 'openCents', r.open_cents, 'paidCents', r.paid_cents,
    'totalCents', r.total_cents, 'paidCount', r.paid_count, 'missingSuppliers', r.missing_suppliers
  ) into captured, snapshot
  from private.salto_xlsx_reports r where r.period = first_day;
  if found then
    -- The worker validator also rejects unexpected item fields, invalid
    -- dates, inconsistent totals and incorrect missing supplier counts.
    if private.valid_sorocaba_xlsx(snapshot, first_day) is not true then
      raise exception 'Invalid position' using errcode = '22023';
    end if;
    snapshot := snapshot || jsonb_build_object('period', first_day, 'capturedAt', captured);
  end if;

  select jsonb_build_object(
    'unit', 'salto_de_pirapora', 'today', today_sp, 'period', first_day, 'enabled', s.enabled,
    'latest', case when s.latest in (
        'disabled', 'probe_queued', 'probe_running', 'ready', 'queued', 'running', 'success',
        'credentials_missing', 'login_required', 'wrong_unit', 'authentication_failed', 'challenge',
        'invalid_report', 'collection_failed', 'wrong_total', 'timeout', 'unavailable'
      ) then s.latest else 'unavailable' end,
    'requestedAt', s.requested_at, 'completedAt', s.completed_at,
    'lastSuccess', s.last_success, 'nextTry', s.next_try, 'report', snapshot
  ) into strict result
  from private.salto_xlsx_state s where s.singleton;
  return result;
end;
$$;

revoke all on function private.dispatch_salto_xlsx(boolean),private.end_salto_xlsx(text),
  public.claim_salto_xlsx(text),public.finish_salto_xlsx(text,jsonb),
  public.get_salto_payables_beta(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.claim_salto_xlsx(text),public.finish_salto_xlsx(text,jsonb),
  public.get_salto_payables_beta(uuid,uuid,text) to service_role;

-- Keep both switches off on install. Scheduling and deactivation commit
-- together, so the scheduler cannot see a briefly enabled job. A reapply
-- must never overwrite a later operator decision or create a second job.
do $install$
declare
  job bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('lyvra_salto_xlsx',0));
  if not exists (select 1 from cron.job where jobname='lyvra_salto_xlsx') then
    job := cron.schedule('lyvra_salto_xlsx','2,12,22,32,42,52 * * * *',
      'select private.dispatch_salto_xlsx()');
    perform cron.alter_job(job_id=>job,active=>false);
  end if;
end;
$install$;
