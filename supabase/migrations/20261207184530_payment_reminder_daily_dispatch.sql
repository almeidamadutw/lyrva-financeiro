-- Service-only dispatch authorization for recurring due-day reminders.
create table private.payment_reminder_daily_authorizations (
  id bigint generated always as identity primary key,
  unit_id bigint not null references public.units (id) on delete restrict,
  authorization_reference text not null check (
    length(btrim(authorization_reference)) between 1 and 240
  ),
  authorized_at timestamptz not null default now(),
  unique (id, unit_id)
);

create table private.payment_reminder_daily_units (
  unit_id bigint primary key references public.units (id) on delete cascade,
  enabled boolean not null default false,
  authorization_id bigint,
  starts_on date,
  starts_at time not null default '09:00',
  ends_at time not null default '18:00',
  foreign key (authorization_id, unit_id)
    references private.payment_reminder_daily_authorizations (id, unit_id) on delete restrict,
  check (starts_at < ends_at),
  check (not enabled or (authorization_id is not null and starts_on is not null))
);

insert into private.payment_reminder_daily_units (unit_id)
select id from public.units where code in ('sorocaba', 'salto_de_pirapora');

create table private.payment_reminder_daily_checks (
  unit_id bigint not null references public.units (id) on delete cascade,
  due_date date not null,
  task_id bigint not null references public.financial_tasks (id) on delete cascade,
  run_id uuid not null,
  outcome text not null check (outcome in ('checking', 'excluded', 'retry', 'reserved')),
  available_at timestamptz not null,
  reason text check (reason ~ '^[a-z_]{1,48}$'),
  updated_at timestamptz not null default now(),
  primary key (unit_id, due_date, task_id)
);

alter table private.payment_reminder_daily_authorizations enable row level security;
alter table private.payment_reminder_daily_units enable row level security;
alter table private.payment_reminder_daily_checks enable row level security;
revoke all on private.payment_reminder_daily_authorizations, private.payment_reminder_daily_units,
  private.payment_reminder_daily_checks from public, anon, authenticated, service_role;

alter table private.payment_reminder_dispatches
  alter column requested_by drop not null,
  add column dispatch_origin text not null default 'pilot',
  add column daily_authorization_id bigint,
  add foreign key (daily_authorization_id, unit_id)
    references private.payment_reminder_daily_authorizations (id, unit_id) on delete restrict,
  add check (
    (dispatch_origin = 'pilot' and requested_by is not null and daily_authorization_id is null)
    or (dispatch_origin = 'daily' and requested_by is null and daily_authorization_id is not null)
  );

create function private.payment_reminder_daily_excluded(p_name text)
returns boolean
language sql immutable set search_path = ''
as $fn$
  select regexp_replace(
    regexp_replace(normalize(lower(coalesce(p_name, '')), NFD), U&'[\0300-\036f]', '', 'g'),
    U&'[\00a0\2007\202f]', ' ', 'g'
  ) ~ '(^|[^[:alnum:]])nao[[:space:]]+mandar[[:space:]]+script($|[^[:alnum:]])';
$fn$;

create function private.payment_reminder_daily_active_unit(p_unit_code text, p_day date)
returns table (unit_id bigint, authorization_id bigint, authorized_at timestamptz)
language sql stable set search_path = ''
as $fn$
  select config.unit_id, auth.id, auth.authorized_at
  from private.payment_reminder_daily_units config
  join public.units u on u.id = config.unit_id and u.is_active
  join private.payment_reminder_daily_authorizations auth
    on auth.id = config.authorization_id and auth.unit_id = config.unit_id
    and auth.authorized_at <= statement_timestamp()
  cross join lateral (select statement_timestamp() at time zone 'America/Sao_Paulo' as local_now) clock
  where u.code = p_unit_code and u.code in ('sorocaba', 'salto_de_pirapora') and config.enabled
    and p_day = clock.local_now::date
    and p_day >= config.starts_on
    and clock.local_now::time >= config.starts_at
    and clock.local_now::time < config.ends_at;
$fn$;

create function private.payment_reminder_daily_candidates(
  p_unit_code text, p_day date, p_task_id bigint default null
)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, due_date date, expected_amount numeric,
  payer_first_name text, payer_phone text
)
language sql stable set search_path = ''
as $fn$
  select c.unit_id, c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    s.posting_day::text, c.due_date, c.expected_amount, c.payer_first_name, c.payer_phone
  from private.payment_reminder_dispatch_candidates(p_unit_code, p_day, p_task_id) c
  join public.financial_tasks t on t.id = c.task_id and t.unit_id = c.unit_id
  join public.patients p on p.id = t.patient_id
  join public.clinicorp_payment_snapshot s
    on s.unit_id = c.unit_id and s.clinicorp_payment_id = c.clinicorp_installment_id
  where not private.payment_reminder_daily_excluded(p.full_name)
    and not private.payment_reminder_daily_excluded(s.patient_name)
    and not private.payment_reminder_daily_excluded(s.raw->>'PatientName')
    and not private.payment_reminder_daily_excluded(s.raw->>'PayerName');
$fn$;

create function private.payment_reminder_daily_group(
  p_unit_code text, p_day date, p_task_id bigint, p_apply_queue boolean
)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, due_date date, expected_amount numeric,
  payer_first_name text, payer_phone text
)
language sql stable set search_path = ''
as $fn$
  with ready as materialized (
    select c.*, coalesce(q.available_at, '-infinity'::timestamptz) as available_at
    from private.payment_reminder_daily_candidates(p_unit_code, p_day, p_task_id) c
    left join private.payment_reminder_daily_checks q
      on q.unit_id = c.unit_id and q.due_date = c.due_date and q.task_id = c.task_id
    where not p_apply_queue or q.task_id is null
      or (q.outcome in ('retry', 'checking') and q.available_at <= statement_timestamp())
  )
  select c.unit_id, c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.post_date, c.due_date, c.expected_amount, c.payer_first_name, c.payer_phone
  from ready c
  where c.post_date = (
    select first.post_date from ready first order by first.available_at, first.task_id limit 1
  )
  order by c.available_at, c.task_id
  limit 12;
$fn$;

create function private.get_payment_reminder_daily_preview(
  p_unit_code text, p_day date, p_task_id bigint
)
returns table (
  task_id bigint, installment_id bigint, clinicorp_installment_id text, clinicorp_patient_id text,
  post_date text, due_date date, expected_amount numeric, payer_first_name text, payer_phone text
)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.post_date, c.due_date, c.expected_amount, c.payer_first_name, c.payer_phone
  from private.payment_reminder_daily_group(p_unit_code, p_day, p_task_id, false) c;
$fn$;

create function private.payment_reminder_daily_available(p_unit_code text, p_day date)
returns boolean
language sql stable set search_path = ''
as $fn$
  select exists (
    select 1 from private.payment_reminder_daily_active_unit(p_unit_code, p_day) active
    where not exists (
      select 1 from private.payment_reminder_daily_checks q
      where q.unit_id = active.unit_id and q.due_date = p_day and q.outcome = 'checking'
        and q.available_at > statement_timestamp()
    ) and exists (
      select 1 from private.payment_reminder_daily_group(p_unit_code, p_day, null, true)
    )
  );
$fn$;

create function private.claim_payment_reminder_daily_batch(p_unit_code text, p_day date, p_run_id uuid)
returns table (
  task_id bigint, installment_id bigint, clinicorp_installment_id text, clinicorp_patient_id text,
  post_date text, due_date date, expected_amount numeric, payer_first_name text, payer_phone text
)
language plpgsql security definer set search_path = '' set statement_timeout = '8s'
as $fn$
declare
  v_unit_id bigint;
begin
  if p_run_id is null then
    return;
  end if;

  select config.unit_id into v_unit_id
  from private.payment_reminder_daily_units config
  join private.payment_reminder_daily_active_unit(p_unit_code, p_day) active
    on active.unit_id = config.unit_id
  for update of config skip locked;

  if v_unit_id is null or exists (
    select 1 from private.payment_reminder_daily_checks q
    where q.unit_id = v_unit_id and q.due_date = p_day and q.outcome = 'checking'
      and q.available_at > statement_timestamp()
  ) then
    return;
  end if;

  return query
  with batch as materialized (
    select * from private.payment_reminder_daily_group(p_unit_code, p_day, null, true)
  ), claimed as (
    insert into private.payment_reminder_daily_checks as q
      (unit_id, due_date, task_id, run_id, outcome, available_at, updated_at)
    select c.unit_id, c.due_date, c.task_id, p_run_id, 'checking',
      statement_timestamp() + interval '3 minutes', statement_timestamp()
    from batch c
    on conflict on constraint payment_reminder_daily_checks_pkey do update
      set run_id = excluded.run_id, outcome = 'checking', available_at = excluded.available_at,
        updated_at = excluded.updated_at, reason = null
      where q.outcome in ('checking', 'retry') and q.available_at <= statement_timestamp()
    returning q.task_id
  )
  select c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.post_date, c.due_date, c.expected_amount, c.payer_first_name, c.payer_phone
  from batch c join claimed a on a.task_id = c.task_id;
end;
$fn$;

create function private.record_payment_reminder_daily_check(
  p_unit_code text, p_day date, p_run_id uuid, p_task_id bigint, p_outcome text, p_reason text
)
returns boolean
language plpgsql security definer set search_path = '' set statement_timeout = '8s'
as $fn$
begin
  if not coalesce(p_outcome in ('excluded', 'retry'), false) then
    return false;
  end if;

  update private.payment_reminder_daily_checks q
  set outcome = p_outcome,
    available_at = case when p_outcome = 'retry' then statement_timestamp() + interval '5 minutes'
      else 'infinity'::timestamptz end,
    updated_at = statement_timestamp(),
    reason = case when p_reason ~ '^[a-z_]{1,48}$' then p_reason end
  from public.units u
  where u.id = q.unit_id and u.code = p_unit_code
    and q.due_date = p_day and q.task_id = p_task_id and q.run_id = p_run_id
    and q.outcome = 'checking' and q.available_at > statement_timestamp();
  return found;
end;
$fn$;

create function private.reserve_payment_reminder_daily_dispatch(
  p_unit_code text, p_day date, p_task_id bigint, p_run_id uuid, p_request_id uuid,
  p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text
)
returns boolean
language plpgsql security definer set search_path = '' set statement_timeout = '8s'
as $fn$
declare
  v_unit_id bigint;
begin
  if p_task_id is null or p_run_id is null or p_request_id is null then
    return false;
  end if;

  insert into private.payment_reminder_dispatches as d (
    request_id, unit_id, task_id, installment_id, due_date, requested_by, opt_in_confirmed_at,
    waba_id, phone_number_id, payer_phone_last4, dispatch_origin, daily_authorization_id
  )
  select p_request_id, c.unit_id, c.task_id, c.installment_id, c.due_date, null, active.authorized_at,
    creds.waba_id, creds.phone_number_id, right(c.payer_phone, 4), 'daily', active.authorization_id
  from private.payment_reminder_daily_candidates(p_unit_code, p_day, p_task_id) c
  join private.payment_reminder_daily_active_unit(p_unit_code, p_day) active on active.unit_id = c.unit_id
  join private.payment_reminder_daily_units config on config.unit_id = c.unit_id
    and config.enabled and config.authorization_id = active.authorization_id
  join private.payment_reminder_daily_checks q
    on q.unit_id = c.unit_id and q.due_date = c.due_date and q.task_id = c.task_id
    and q.run_id = p_run_id and q.outcome = 'checking' and q.available_at > statement_timestamp()
  join private.whatsapp_embedded_credentials creds on creds.unit_id = c.unit_id
    and creds.waba_id = p_waba_id and creds.phone_number_id = p_phone_number_id
    and creds.token_cipher <> '' and creds.token_iv <> ''
  join public.integration_connections connection on connection.unit_id = c.unit_id
    and connection.provider = 'whatsapp' and connection.status in ('pending', 'connected')
    and connection.secret_reference = 'private.whatsapp_embedded_credentials:' || c.unit_id
    and connection.non_secret_config->>'waba_id' = creds.waba_id
    and connection.non_secret_config->>'phone_number_id' = creds.phone_number_id
    and connection.non_secret_config->>'template_boleto_d1_status' = 'APPROVED'
    and nullif(btrim(connection.non_secret_config->>'template_boleto_d1'), '') is not null
    and connection.non_secret_config->>'template_language' = 'pt_BR'
  where c.payer_phone = p_payer_phone and c.payer_first_name = p_payer_first_name
  for share of config for update of q
  on conflict do nothing
  returning d.unit_id into v_unit_id;

  if v_unit_id is null then
    return false;
  end if;

  update private.payment_reminder_daily_checks q
  set outcome = 'reserved', available_at = 'infinity'::timestamptz, updated_at = statement_timestamp()
  where q.unit_id = v_unit_id and q.due_date = p_day and q.task_id = p_task_id;
  return true;
end;
$fn$;

create function public.get_payment_reminder_daily_preview(
  p_unit_code text, p_day date, p_task_id bigint default null
)
returns table (
  task_id bigint, installment_id bigint, clinicorp_installment_id text, clinicorp_patient_id text,
  post_date text, due_date date, expected_amount numeric, payer_first_name text, payer_phone text
)
language sql stable security invoker set search_path = ''
as $fn$
  select * from private.get_payment_reminder_daily_preview(p_unit_code, p_day, p_task_id);
$fn$;

create function public.claim_payment_reminder_daily_batch(p_unit_code text, p_day date, p_run_id uuid)
returns table (
  task_id bigint, installment_id bigint, clinicorp_installment_id text, clinicorp_patient_id text,
  post_date text, due_date date, expected_amount numeric, payer_first_name text, payer_phone text
)
language sql volatile security invoker set search_path = ''
as $fn$
  select * from private.claim_payment_reminder_daily_batch(p_unit_code, p_day, p_run_id);
$fn$;

create function public.record_payment_reminder_daily_check(
  p_unit_code text, p_day date, p_run_id uuid, p_task_id bigint, p_outcome text, p_reason text default null
)
returns boolean
language sql volatile security invoker set search_path = ''
as $fn$
  select private.record_payment_reminder_daily_check(p_unit_code, p_day, p_run_id, p_task_id, p_outcome, p_reason);
$fn$;

create function public.reserve_payment_reminder_daily_dispatch(
  p_unit_code text, p_day date, p_task_id bigint, p_run_id uuid, p_request_id uuid,
  p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text
)
returns boolean
language sql volatile security invoker set search_path = ''
as $fn$
  select private.reserve_payment_reminder_daily_dispatch(
    p_unit_code, p_day, p_task_id, p_run_id, p_request_id,
    p_waba_id, p_phone_number_id, p_payer_first_name, p_payer_phone
  );
$fn$;

revoke all on function
  private.payment_reminder_daily_excluded(text),
  private.payment_reminder_daily_active_unit(text, date),
  private.payment_reminder_daily_candidates(text, date, bigint),
  private.payment_reminder_daily_group(text, date, bigint, boolean),
  private.payment_reminder_daily_available(text, date),
  private.get_payment_reminder_daily_preview(text, date, bigint),
  private.claim_payment_reminder_daily_batch(text, date, uuid),
  private.record_payment_reminder_daily_check(text, date, uuid, bigint, text, text),
  private.reserve_payment_reminder_daily_dispatch(text, date, bigint, uuid, uuid, text, text, text, text),
  public.get_payment_reminder_daily_preview(text, date, bigint),
  public.claim_payment_reminder_daily_batch(text, date, uuid),
  public.record_payment_reminder_daily_check(text, date, uuid, bigint, text, text),
  public.reserve_payment_reminder_daily_dispatch(text, date, bigint, uuid, uuid, text, text, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  private.get_payment_reminder_daily_preview(text, date, bigint),
  private.claim_payment_reminder_daily_batch(text, date, uuid),
  private.record_payment_reminder_daily_check(text, date, uuid, bigint, text, text),
  private.reserve_payment_reminder_daily_dispatch(text, date, bigint, uuid, uuid, text, text, text, text),
  public.get_payment_reminder_daily_preview(text, date, bigint),
  public.claim_payment_reminder_daily_batch(text, date, uuid),
  public.record_payment_reminder_daily_check(text, date, uuid, bigint, text, text),
  public.reserve_payment_reminder_daily_dispatch(text, date, bigint, uuid, uuid, text, text, text, text)
to service_role;

notify pgrst, 'reload schema';
