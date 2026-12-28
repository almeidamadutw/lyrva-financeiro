-- Sorocaba only. The hourly job stays dormant until an operator enables it.
-- No Clinicorp credentials, raw workbooks or links to financial write paths.
create table if not exists private.sorocaba_xlsx_state (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  latest text not null default 'disabled',
  last_success timestamptz,
  failures integer not null default 0 check (failures between 0 and 3),
  history jsonb not null default '[]'::jsonb,
  day date, request_id bigint, requested_at timestamptz, completed_at timestamptz,
  next_try timestamptz, expires_at timestamptz,
  token_hash bytea check (octet_length(token_hash)=32),
  ticket_hash bytea check (octet_length(ticket_hash)=32),
  check (num_nonnulls(token_hash,ticket_hash)=case when expires_at is null then 0 else 1 end)
);
create table if not exists private.sorocaba_xlsx_reports (
  period date primary key check (extract(day from period)=1),
  captured_at timestamptz not null,
  items jsonb not null check (jsonb_array_length(items) between 1 and 1000),
  open_cents bigint not null check (open_cents>0),
  paid_cents bigint not null check (paid_cents>=0),
  total_cents bigint not null check (total_cents=open_cents+paid_cents),
  paid_count integer not null check (paid_count between 0 and 1000-jsonb_array_length(items)),
  missing_suppliers integer not null check (missing_suppliers between 0 and jsonb_array_length(items))
);
alter table private.sorocaba_xlsx_state enable row level security;
alter table private.sorocaba_xlsx_reports enable row level security;
revoke all on private.sorocaba_xlsx_state,private.sorocaba_xlsx_reports from public,anon,authenticated,service_role;
insert into private.sorocaba_xlsx_state default values on conflict (singleton) do nothing;

-- Called only with a lock on the singleton. Keep the last ten outcomes,
-- including expired runs. No access token or report detail in the history.
create or replace function private.end_sorocaba_xlsx(p_status text)
returns void language plpgsql security invoker set search_path='' as $$
declare
  ts timestamptz:=clock_timestamp();
  probe boolean;
begin
  select latest in ('probe_queued','probe_running') into probe from private.sorocaba_xlsx_state where singleton;
  update private.sorocaba_xlsx_state s set
    latest=p_status, completed_at=ts, expires_at=null, token_hash=null, ticket_hash=null,
    failures=case when probe then s.failures when p_status='success' then 0 else least(s.failures+1,3) end,
    last_success=case when not probe and p_status='success' then ts else s.last_success end,
    enabled=not probe and s.enabled and p_status not in ('credentials_missing','login_required','wrong_unit','authentication_failed','challenge')
      and (p_status='success' or s.failures<2),
    history=jsonb_build_array(jsonb_build_object('at',ts,'status',p_status,'probe',probe)) ||
      coalesce((select jsonb_agg(h.value order by h.ordinality)
        from jsonb_array_elements(s.history) with ordinality h where h.ordinality<=9),'[]'::jsonb)
    where s.singleton;
end;
$$;

-- Only an explicit administrative call may probe the disabled worker.
-- Cron never passes true. Probes share the same lock and expiry but never
-- change the capture cooldown, failure counter, or successful position.
create or replace function private.dispatch_sorocaba_xlsx(p_probe boolean default false)
returns bigint language plpgsql security invoker set search_path='' as $$
declare
  s private.sorocaba_xlsx_state;
  ts timestamptz; current_sp date; token text; job bigint;
begin
  select * into s from private.sorocaba_xlsx_state where singleton for update skip locked;
  if not found then return null; end if;
  ts:=clock_timestamp();
  current_sp:=(ts at time zone 'America/Sao_Paulo')::date;
  if s.expires_at is not null then
    if s.expires_at>ts and s.day=current_sp then return null; end if;
    perform private.end_sorocaba_xlsx('timeout');
    select * into s from private.sorocaba_xlsx_state where singleton;
  end if;
  if p_probe is null or p_probe=s.enabled
     or (not p_probe and (s.failures>=3 or s.next_try>ts))
     or not exists(select 1 from public.units where code='sorocaba' and is_active)
    then return null; end if;

  -- Keep the lock and the rate limit even on synchronous queue failures.
  update private.sorocaba_xlsx_state set requested_at=ts,
    latest=case when p_probe then 'probe_queued' else 'queued' end,
    next_try=case when p_probe then next_try else ts+interval '55 minutes' end,
    day=current_sp, request_id=null, completed_at=null where singleton;
  begin
    token:=encode(extensions.gen_random_bytes(32),'hex');
    job:=net.http_post(
      url:='https://lyvrafinanceiro.com.br/api/clinicorp/sorocaba',
      headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||token),
      body:='{}'::jsonb, timeout_milliseconds:=200000
    );
    if job is null then raise exception 'Queue unavailable'; end if;
    update private.sorocaba_xlsx_state set request_id=job,
      token_hash=sha256(convert_to(token,'UTF8')), expires_at=ts+interval '8 minutes' where singleton;
  exception when others then
    perform private.end_sorocaba_xlsx('unavailable');
    return null;
  end;
  return job;
end;
$$;

-- A trusted Edge Function verifies the workload before using service_role.
-- A dispatch token is never sufficient by itself, even if visible in pg_net.
-- It can be redeemed once for a fresh, independent ticket and the permitted day.
create or replace function public.claim_sorocaba_xlsx(p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s private.sorocaba_xlsx_state;
  ts timestamptz; ticket text;
begin
  if p_token is null or p_token!~'^[0-9a-f]{64}$' then return null; end if;
  select * into s from private.sorocaba_xlsx_state
    where singleton and token_hash=sha256(convert_to(p_token,'UTF8')) for update;
  if not found then return null; end if;
  ts:=clock_timestamp();
  if s.latest<>(case when s.enabled then 'queued' else 'probe_queued' end)
     or s.expires_at<=ts or s.day<>(ts at time zone 'America/Sao_Paulo')::date then
    perform private.end_sorocaba_xlsx('timeout');
    return null;
  end if;
  if not exists(select 1 from public.units where code='sorocaba' and is_active) then
    perform private.end_sorocaba_xlsx('wrong_unit');
    return null;
  end if;
  ticket:=encode(extensions.gen_random_bytes(32),'hex');
  update private.sorocaba_xlsx_state set
    latest=case when s.enabled then 'running' else 'probe_running' end, token_hash=null,
    ticket_hash=sha256(convert_to(ticket,'UTF8')) where singleton;
  return jsonb_build_object('ticket',ticket,'day',to_char(s.day,'YYYY-MM-DD'))
    || case when s.enabled then '{}'::jsonb else '{"probe":true}'::jsonb end;
end;
$$;

-- Validate the complete, sanitized position again at the database boundary.
-- Identical rows may be distinct bills because this export has no immutable ID.
create or replace function private.valid_sorocaba_xlsx(p jsonb,first_day date)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
  fields text[]:=array['items','openCents','paidCents','totalCents','paidCount','missingSuppliers'];
  line_fields text[]:=array['account','supplier','category','due','cents','kind'];
  e jsonb; k text; d date; amount bigint; total_open bigint:=0; missing integer:=0;
  paid bigint; paid_count integer;
begin
  if jsonb_typeof(p) is distinct from 'object' or not (p ?& fields) or p-fields<>'{}'::jsonb
    or jsonb_typeof(p->'items')<>'array' or jsonb_array_length(p->'items') not between 1 and 1000
    then return false; end if;
  foreach k in array fields[2:6] loop
    if jsonb_typeof(p->k)<>'number' or (p->>k)!~'^[0-9]{1,14}$' then return false; end if;
  end loop;
  paid:=(p->>'paidCents')::bigint;
  paid_count:=(p->>'paidCount')::integer;
  if paid_count+jsonb_array_length(p->'items')>1000 or paid>paid_count::bigint*99999999999
    then return false; end if;
  for e in select value from jsonb_array_elements(p->'items') loop
    if jsonb_typeof(e)<>'object' or not (e ?& line_fields) or e-line_fields<>'{}'::jsonb
      or jsonb_typeof(e->'kind')<>'string' or e->>'kind' not in ('fixed','variable','unknown')
      or jsonb_typeof(e->'due')<>'string' or (e->>'due')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(e->'cents')<>'number' or (e->>'cents')!~'^[1-9][0-9]{0,10}$'
      then return false; end if;
    d:=(e->>'due')::date;
    if d<first_day or d>=first_day+interval '1 month' then return false; end if;
    foreach k in array array['account','supplier','category'] loop
      if k='supplier' and e->k='null'::jsonb then missing:=missing+1;
      elsif jsonb_typeof(e->k)<>'string' or length(e->>k) not between 1 and 120
        or (e->>k)~'[[:cntrl:]]|^[[:space:]]*$' then return false;
      end if;
    end loop;
    amount:=(e->>'cents')::bigint;
    total_open:=total_open+amount;
  end loop;
  return total_open=(p->>'openCents')::bigint and total_open+paid=(p->>'totalCents')::bigint
    and missing=(p->>'missingSuppliers')::integer;
exception when data_exception then return false;
end;
$$;

create or replace function public.finish_sorocaba_xlsx(p_ticket text,p_result jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  s private.sorocaba_xlsx_state;
  ts timestamptz; first_day date; err text;
begin
  if p_ticket is null or p_ticket!~'^[0-9a-f]{64}$' then return false; end if;
  select * into s from private.sorocaba_xlsx_state
    where singleton and ticket_hash=sha256(convert_to(p_ticket,'UTF8')) for update;
  if not found then return false; end if;
  ts:=clock_timestamp();
  if s.latest<>(case when s.enabled then 'running' else 'probe_running' end)
     or s.expires_at<=ts or s.day<>(ts at time zone 'America/Sao_Paulo')::date then
    perform private.end_sorocaba_xlsx('timeout');
    return false;
  end if;
  if not exists(select 1 from public.units where code='sorocaba' and is_active) then
    perform private.end_sorocaba_xlsx('wrong_unit');
    return false;
  end if;
  if s.latest='probe_running' then
    err:=p_result->>'probe';
    if err in ('ready','credentials_missing','unavailable') and p_result=jsonb_build_object('probe',err) then
      perform private.end_sorocaba_xlsx(err);
      return true;
    end if;
    perform private.end_sorocaba_xlsx('unavailable');
    return false;
  end if;
  err:=p_result->>'error';
  if err in ('credentials_missing','login_required','wrong_unit','authentication_failed','challenge',
      'invalid_report','collection_failed','wrong_total','timeout','unavailable')
    and p_result=jsonb_build_object('error',err) then
    perform private.end_sorocaba_xlsx(err);
    return true;
  end if;
  first_day:=s.day-extract(day from s.day)::integer+1;
  if private.valid_sorocaba_xlsx(p_result,first_day) is not true then
    perform private.end_sorocaba_xlsx('invalid_report');
    return false;
  end if;
  insert into private.sorocaba_xlsx_reports
    (period,captured_at,items,open_cents,paid_cents,total_cents,paid_count,missing_suppliers)
  values (first_day,ts,p_result->'items',(p_result->>'openCents')::bigint,(p_result->>'paidCents')::bigint,
    (p_result->>'totalCents')::bigint,(p_result->>'paidCount')::integer,(p_result->>'missingSuppliers')::integer)
  on conflict (period) do update set captured_at=excluded.captured_at,items=excluded.items,
    open_cents=excluded.open_cents,paid_cents=excluded.paid_cents,total_cents=excluded.total_cents,
    paid_count=excluded.paid_count,missing_suppliers=excluded.missing_suppliers;
  perform private.end_sorocaba_xlsx('success');
  return true;
end;
$$;

revoke all on function private.dispatch_sorocaba_xlsx(boolean),private.end_sorocaba_xlsx(text),
  private.valid_sorocaba_xlsx(jsonb,date),public.claim_sorocaba_xlsx(text),public.finish_sorocaba_xlsx(text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.claim_sorocaba_xlsx(text),public.finish_sorocaba_xlsx(text,jsonb) to service_role;
select cron.schedule('lyvra_sorocaba_xlsx','17 * * * *','select private.dispatch_sorocaba_xlsx()');
