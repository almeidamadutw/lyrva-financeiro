-- The contact is taken from /patient/get. Financial titles are never a phone source.
create table private.clinicorp_patient_reminder_contacts (
  patient_unit_id bigint primary key references public.patient_units (id) on delete cascade,
  unit_id bigint not null references public.units (id),
  clinicorp_patient_id text not null,
  phone text check (phone ~ '^55[1-9][0-9]{9,10}$'),
  full_name text check (length(btrim(full_name)) between 1 and 240),
  checked_at timestamptz not null,
  source text not null check (source in ('clinicorp_api', 'clinicorp_ui')),
  check (phone is null or full_name is not null)
);

create table private.clinicorp_patient_reminder_contact_jobs (
  patient_unit_id bigint primary key references public.patient_units (id) on delete cascade,
  unit_id bigint not null references public.units (id),
  clinicorp_patient_id text not null,
  due_date date not null,
  available_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  check ((lease_token is null) = (lease_until is null))
);

create index clinicorp_patient_reminder_contact_jobs_ready_idx
on private.clinicorp_patient_reminder_contact_jobs (unit_id, available_at, due_date);

alter table private.clinicorp_patient_reminder_contacts enable row level security;
alter table private.clinicorp_patient_reminder_contact_jobs enable row level security;
revoke all on private.clinicorp_patient_reminder_contacts, private.clinicorp_patient_reminder_contact_jobs
from public, anon, authenticated, service_role;

alter table private.clinicorp_sync_unit_limits
add column next_patient_reminder_contact_at timestamptz not null default '-infinity';

create function private.queue_clinicorp_reminder_contacts()
returns integer
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_jobs integer;
  v_local_day date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
begin
  with open_contacts as materialized (
    select pu.id, pu.unit_id, pu.clinicorp_patient_id,
      coalesce(min(i.due_date) filter (where i.due_date >= v_local_day),
        max(i.due_date)) as due_date
    from public.installments i
    join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
    join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = i.unit_id
    join public.units u on u.id = pu.unit_id and u.is_active
    join public.patients p on p.id = pu.patient_id and p.archived_at is null
    join public.clinicorp_payment_snapshot s on s.unit_id = i.unit_id
      and s.clinicorp_payment_id = i.clinicorp_installment_id and s.clinicorp_patient_id = pu.clinicorp_patient_id
    left join private.clinicorp_patient_reminder_contacts c
      on c.patient_unit_id = pu.id and c.unit_id = pu.unit_id
      and c.clinicorp_patient_id = pu.clinicorp_patient_id
    where u.code in ('sorocaba', 'salto_de_pirapora')
      and pu.is_active and pu.clinicorp_patient_id ~ '^[0-9]{1,30}$'
      and pu.settled_at is null and p.settled_at is null
      and not coalesce(p.reminder_opt_out, false) and not coalesce(pu.reminder_opt_out, false)
      and not private.payment_reminder_daily_excluded(p.full_name)
      and pp.status = 'active' and pp.archived_at is null
      and i.source = 'clinicorp' and i.status in ('pending', 'processing', 'overdue')
      and s.payment_form ilike '%boleto%' and not s.payment_received and not s.payment_confirmed and not s.cancelled
      and coalesce(c.checked_at, '-infinity') <= statement_timestamp() - interval '6 days'
    group by pu.id, pu.unit_id, pu.clinicorp_patient_id
  ), discarded as (
    delete from private.clinicorp_patient_reminder_contact_jobs j
    where (j.lease_until is null or j.lease_until <= statement_timestamp())
      and not exists (select 1 from open_contacts c where c.id = j.patient_unit_id)
  ), queued as (
    insert into private.clinicorp_patient_reminder_contact_jobs
      (patient_unit_id, unit_id, clinicorp_patient_id, due_date)
    select id, unit_id, clinicorp_patient_id, due_date from open_contacts
    on conflict (patient_unit_id) do update set
      unit_id = excluded.unit_id, clinicorp_patient_id = excluded.clinicorp_patient_id, due_date = excluded.due_date,
      available_at = case when (clinicorp_patient_reminder_contact_jobs.unit_id, clinicorp_patient_reminder_contact_jobs.clinicorp_patient_id)
        = (excluded.unit_id, excluded.clinicorp_patient_id)
        then clinicorp_patient_reminder_contact_jobs.available_at else statement_timestamp() end,
      lease_token = null, lease_until = null
    where (clinicorp_patient_reminder_contact_jobs.lease_until is null
        or clinicorp_patient_reminder_contact_jobs.lease_until <= statement_timestamp())
      and (clinicorp_patient_reminder_contact_jobs.unit_id, clinicorp_patient_reminder_contact_jobs.clinicorp_patient_id,
        clinicorp_patient_reminder_contact_jobs.due_date)
        is distinct from (excluded.unit_id, excluded.clinicorp_patient_id, excluded.due_date)
    returning patient_unit_id
  )
  select count(*)::integer into v_jobs from queued;
  return v_jobs;
end;
$fn$;

create function private.clinicorp_reminder_contact_has_source_priority(p_unit_id bigint, p_now timestamptz)
returns boolean
language sql stable set search_path = ''
as $fn$
  select (
    (p_now at time zone 'America/Sao_Paulo')::time < time '08:00'
    or (p_now at time zone 'America/Sao_Paulo')::time >= time '18:10'
  )
  -- Reserve at most half the off-hours for contacts, even if the worker is offline.
  and extract(minute from p_now at time zone 'America/Sao_Paulo')::integer % 4 < 2
  and exists (select 1 from cron.job where jobname = 'lyvra_clinicorp_reminder_contacts' and active)
  and exists (
    select 1 from public.integration_connections c where c.unit_id = p_unit_id
      and c.provider = 'clinicorp' and c.status = 'connected'
      and nullif(btrim(c.non_secret_config->>'subscriber_id'), '') is not null
  )
  and not exists (
    select 1 from private.clinicorp_sync_unit_limits limits
    where limits.unit_id = p_unit_id and limits.next_patient_reminder_contact_at > p_now
  )
  and exists (
    select 1 from private.clinicorp_patient_reminder_contact_jobs j
    join public.patient_units pu on pu.id = j.patient_unit_id and pu.unit_id = j.unit_id
      and pu.clinicorp_patient_id = j.clinicorp_patient_id and pu.is_active
    where j.unit_id = p_unit_id and j.available_at <= p_now
      and (j.lease_until is null or j.lease_until <= p_now)
  );
$fn$;

create function public.claim_clinicorp_reminder_contact(p_unit_code text, p_patient_unit_id bigint default null)
returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '8s'
as $fn$
declare
  v_unit_id bigint;
  v_now timestamptz;
  v_job private.clinicorp_patient_reminder_contact_jobs%rowtype;
  v_lease_token uuid;
begin
  perform private.require_clinicorp_service();
  select id into v_unit_id from public.units
  where is_active and code = p_unit_code and code in ('sorocaba', 'salto_de_pirapora');
  if not found then return null; end if;

  perform 1 from private.clinicorp_sync_control where singleton and enabled for update;
  if not found then return null; end if;
  v_now := clock_timestamp();
  if private.payment_reminder_has_source_priority(v_unit_id, v_now)
    or (p_patient_unit_id is null and not private.clinicorp_reminder_contact_has_source_priority(v_unit_id, v_now))
  then return null; end if;

  select j.* into v_job
  from private.clinicorp_patient_reminder_contact_jobs j
  join public.patient_units pu on pu.id = j.patient_unit_id and pu.unit_id = j.unit_id
    and pu.clinicorp_patient_id = j.clinicorp_patient_id and pu.is_active
  left join private.clinicorp_patient_reminder_contacts c
    on c.patient_unit_id = j.patient_unit_id and c.unit_id = j.unit_id
    and c.clinicorp_patient_id = j.clinicorp_patient_id
  where j.unit_id = v_unit_id and j.available_at <= v_now
    and (j.lease_until is null or j.lease_until <= v_now)
    and (p_patient_unit_id is null or j.patient_unit_id = p_patient_unit_id)
  order by
    -- Due-soon titles go first. Past-due titles cannot displace other reviews indefinitely.
    (j.due_date between (v_now at time zone 'America/Sao_Paulo')::date
      and (v_now at time zone 'America/Sao_Paulo')::date + 8) desc,
    c.checked_at asc nulls first, j.due_date, j.patient_unit_id
  limit 1 for update of j skip locked;
  if not found or not private.reserve_payment_reminder_source_read(p_unit_code) then return null; end if;

  v_lease_token := gen_random_uuid();
  update private.clinicorp_sync_unit_limits
    set next_patient_reminder_contact_at = v_now + interval '2 minutes' where unit_id = v_unit_id;
  update private.clinicorp_patient_reminder_contact_jobs
    set lease_token = v_lease_token, lease_until = v_now + interval '2 minutes'
    where patient_unit_id = v_job.patient_unit_id;
  return jsonb_build_object('patient_unit_id', v_job.patient_unit_id,
    'clinicorp_patient_id', v_job.clinicorp_patient_id, 'lease_token', v_lease_token);
end;
$fn$;

create function public.finish_clinicorp_reminder_contact(
  p_patient_unit_id bigint, p_lease_token uuid, p_full_name text, p_phone text, p_retry boolean
) returns boolean
language plpgsql security definer set search_path = '' set statement_timeout = '8s'
as $fn$
declare
  v_job private.clinicorp_patient_reminder_contact_jobs%rowtype;
  v_patient_id bigint;
  v_checked_at timestamptz;
begin
  perform private.require_clinicorp_service();
  select j.* into v_job from private.clinicorp_patient_reminder_contact_jobs j
  where j.patient_unit_id = p_patient_unit_id and j.lease_token = p_lease_token
    and j.lease_until > clock_timestamp()
  for update;
  if not found then return false; end if;

  if p_retry then
    update private.clinicorp_patient_reminder_contact_jobs
      set lease_token = null, lease_until = null, available_at = clock_timestamp() + interval '30 minutes'
      where patient_unit_id = p_patient_unit_id;
    return true;
  end if;

  select pu.patient_id into v_patient_id from public.patient_units pu
  where pu.id = p_patient_unit_id and pu.unit_id = v_job.unit_id and pu.is_active
    and pu.clinicorp_patient_id = v_job.clinicorp_patient_id
  for share;
  if not found then
    delete from private.clinicorp_patient_reminder_contact_jobs where patient_unit_id = p_patient_unit_id;
    return false;
  end if;
  v_checked_at := v_job.lease_until - interval '2 minutes';

  insert into private.clinicorp_patient_reminder_contacts
    (patient_unit_id, unit_id, clinicorp_patient_id, phone, full_name, checked_at, source)
  values (p_patient_unit_id, v_job.unit_id, v_job.clinicorp_patient_id, p_phone, p_full_name, v_checked_at, 'clinicorp_api')
  on conflict (patient_unit_id) do update set
    unit_id = excluded.unit_id, clinicorp_patient_id = excluded.clinicorp_patient_id,
    phone = excluded.phone, full_name = excluded.full_name,
    checked_at = excluded.checked_at, source = excluded.source
  where clinicorp_patient_reminder_contacts.checked_at <= excluded.checked_at;

  -- LYVRA's displayed phone belongs to the patient across all units. A
  -- single-unit lookup cannot decide ambiguous cross-unit disagreements.
  if found and p_phone is not null then
    update public.patients p set phone = p_phone, updated_at = statement_timestamp()
    where p.id = v_patient_id and p.archived_at is null and p.phone is distinct from p_phone
      and not exists (
        select 1 from public.patient_units other
        where other.patient_id = p.id and other.id <> p_patient_unit_id and other.is_active
      );
  end if;

  delete from private.clinicorp_patient_reminder_contact_jobs where patient_unit_id = p_patient_unit_id;
  return true;
end;
$fn$;

create function private.dispatch_clinicorp_reminder_contacts(p_patient_unit_id bigint default null)
returns bigint
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_body jsonb := '{}'::jsonb;
  v_unit_code text;
  v_secret text;
begin
  if p_patient_unit_id is not null then
    select u.code into v_unit_code from public.patient_units pu
    join public.units u on u.id = pu.unit_id
    where pu.id = p_patient_unit_id and pu.is_active and u.is_active
      and u.code in ('sorocaba', 'salto_de_pirapora') and pu.clinicorp_patient_id ~ '^[0-9]{1,30}$';
    if not found then return null; end if;
    insert into private.clinicorp_patient_reminder_contact_jobs (patient_unit_id, unit_id, clinicorp_patient_id, due_date)
    select pu.id, pu.unit_id, pu.clinicorp_patient_id, (now() at time zone 'America/Sao_Paulo')::date
    from public.patient_units pu where pu.id = p_patient_unit_id
    on conflict (patient_unit_id) do nothing;
    v_body := jsonb_build_object('patient_unit_id', p_patient_unit_id, 'unit_code', v_unit_code);
  elsif not exists (
    select 1 from public.units u where u.is_active and u.code in ('sorocaba', 'salto_de_pirapora')
      and private.clinicorp_reminder_contact_has_source_priority(u.id, clock_timestamp())
  ) then return null;
  end if;

  select secret into v_secret from public.system_secrets where key = 'clinicorp_auto_sync_key';
  if nullif(v_secret, '') is null then return null; end if;
  return net.http_post(
    url := 'https://mzungwfjrhauyirmjvxi.supabase.co/functions/v1/clinicorp-reminder-contacts',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-lyvra-cron-key', v_secret),
    body := v_body, timeout_milliseconds := 30000
  );
end;
$fn$;

revoke all on function private.queue_clinicorp_reminder_contacts(),
  private.clinicorp_reminder_contact_has_source_priority(bigint, timestamptz),
  private.dispatch_clinicorp_reminder_contacts(bigint)
from public, anon, authenticated, service_role;
revoke all on function public.claim_clinicorp_reminder_contact(text, bigint),
  public.finish_clinicorp_reminder_contact(bigint, uuid, text, text, boolean)
from public, anon, authenticated;
grant execute on function public.claim_clinicorp_reminder_contact(text, bigint),
  public.finish_clinicorp_reminder_contact(bigint, uuid, text, text, boolean)
to service_role;

-- Deploy the Edge function before enabling either job.
select cron.alter_job(cron.schedule('lyvra_clinicorp_reminder_contacts_queue', '5 * * * *',
  'select private.queue_clinicorp_reminder_contacts()'), active := false);
select cron.alter_job(cron.schedule('lyvra_clinicorp_reminder_contacts', '* * * * *',
  'select private.dispatch_clinicorp_reminder_contacts()'), active := false);

-- Share one bounded off-hours contact slot with the existing financial worker.
create or replace function public.claim_clinicorp_sync_job()
returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_job private.clinicorp_sync_days%rowtype;
  v_control private.clinicorp_sync_control%rowtype;
  v_token uuid;
  v_now timestamptz;
  v_reminder_priority_units bigint[];
  v_contact_priority_units bigint[];
begin
  perform private.require_clinicorp_service();
  select * into v_control from private.clinicorp_sync_control where singleton for update;
  if not v_control.enabled then return null; end if;
  if exists (
    select 1 from private.clinicorp_sync_days where status = 'working' and lease_until > clock_timestamp()
  ) then return null; end if;

  v_now := clock_timestamp();
  select array(select config.unit_id from private.payment_reminder_daily_units config
    where private.payment_reminder_has_source_priority(config.unit_id, v_now)) into v_reminder_priority_units;
  select array(select u.id from public.units u where u.is_active
    and private.clinicorp_reminder_contact_has_source_priority(u.id, v_now)) into v_contact_priority_units;

  select j.* into v_job from private.clinicorp_sync_days j
    left join private.clinicorp_sync_unit_limits limits on limits.unit_id = j.unit_id
    where (j.phase <> 'fetch' or (
        j.unit_id <> all(v_reminder_priority_units)
        and j.unit_id <> all(v_contact_priority_units)
        and coalesce(limits.next_source_at, '-infinity'::timestamptz) <= v_now
      ))
      and j.next_attempt_at <= now() and (j.status <> 'working' or j.lease_until <= v_now)
    order by
      (j.phase <> 'fetch' and j.status in ('working', 'retry')) desc,
      -- Every fifth claim reserves capacity for never-scanned history.
      (v_control.claims % 5 = 4 and j.last_success_at is null) desc,
      case when j.last_success_at is null or j.last_success_at < now() - interval '12 hours'
        or j.refresh_requested_at > coalesce(j.observed_at, '-infinity'::timestamptz)
        or (j.priority >= 300 and j.last_success_at < now() - interval '15 minutes')
        then j.priority else 0 end desc,
      (j.unit_id is distinct from v_control.last_unit_id) desc,
      j.last_success_at asc nulls first, j.next_attempt_at, j.id
    limit 1 for update of j skip locked;
  if not found then return null; end if;

  v_token := gen_random_uuid();
  update private.clinicorp_sync_days set status = 'working', lease_token = v_token,
    lease_until = clock_timestamp() + interval '2 minutes', attempts = attempts + 1,
    last_error = null, updated_at = now() where id = v_job.id;
  if v_job.phase = 'fetch' then
    insert into private.clinicorp_sync_unit_limits (unit_id, next_source_at)
      values (v_job.unit_id, clock_timestamp() + interval '30 seconds')
    on conflict (unit_id) do update set
      next_source_at = greatest(private.clinicorp_sync_unit_limits.next_source_at, excluded.next_source_at),
      updated_at = now();
  end if;
  update private.clinicorp_sync_control set last_unit_id = v_job.unit_id, claims = claims + 1 where singleton;
  return jsonb_build_object('id', v_job.id, 'unit_id', v_job.unit_id,
    'unit_code', (select code from public.units where id = v_job.unit_id), 'posting_day', v_job.posting_day,
    'phase', v_job.phase, 'lease_token', v_token, 'cursor', v_job.apply_cursor, 'returned_rows', v_job.returned_rows);
end;
$fn$;
