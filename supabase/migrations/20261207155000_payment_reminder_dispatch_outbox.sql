-- One short-lived, exact-title permit for the manually authorized pilot. Empty by default.
create table private.payment_reminder_pilot_permit (
  singleton boolean primary key default true check (singleton),
  unit_id bigint not null references public.units (id) on delete cascade,
  task_id bigint not null references public.financial_tasks (id) on delete cascade,
  due_date date not null,
  payer_phone_hash bytea not null check (octet_length(payer_phone_hash) = 32),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (due_date = (created_at at time zone 'America/Sao_Paulo')::date),
  check (expires_at > created_at and expires_at <= created_at + interval '30 minutes')
);

alter table private.payment_reminder_pilot_permit enable row level security;
revoke all on private.payment_reminder_pilot_permit from public, anon, authenticated, service_role;

-- Durable claim before a patient reminder submission.
create table private.payment_reminder_dispatches (
  request_id uuid primary key,
  unit_id bigint not null references public.units (id) on delete restrict,
  task_id bigint not null references public.financial_tasks (id) on delete restrict,
  installment_id bigint not null,
  due_date date not null,
  requested_by uuid not null,
  opt_in_confirmed_at timestamptz not null,
  waba_id text not null check (waba_id ~ '^[0-9]{6,30}$'),
  phone_number_id text not null check (phone_number_id ~ '^[0-9]{6,30}$'),
  payer_phone_last4 text not null check (payer_phone_last4 ~ '^[0-9]{4}$'),
  status text not null default 'submitting' check (status in (
    'submitting', 'accepted', 'rejected', 'unconfirmed', 'sent', 'delivered', 'read', 'failed'
  )),
  external_message_id text unique check (
    length(external_message_id) <= 506 and external_message_id ~ '^wamid[.][A-Za-z0-9_+=/.-]+$'
  ),
  error_code text,
  provider_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (unit_id, due_date, installment_id),
  foreign key (installment_id, unit_id)
    references public.installments (id, unit_id) on delete restrict
);

alter table private.payment_reminder_dispatches enable row level security;
revoke all on private.payment_reminder_dispatches from public, anon, authenticated, service_role;

create function private.payment_reminder_dispatch_candidates(
  p_unit_code text, p_day date, p_task_id bigint default null
)
returns table (
  unit_id bigint,
  task_id bigint,
  installment_id bigint,
  clinicorp_installment_id text,
  clinicorp_patient_id text,
  post_date text,
  due_date date,
  expected_amount numeric,
  payer_first_name text,
  payer_phone text
)
language sql
stable
security definer
set search_path = ''
set statement_timeout = '8s'
as $fn$
  select u.id, t.id, i.id, i.clinicorp_installment_id, pu.clinicorp_patient_id,
    btrim(s.raw->>'PostDate'), i.due_date, i.expected_amount, payer.first_name, payer.phone
  from public.units u
  join public.financial_tasks t on t.unit_id = u.id
  join public.installments i on i.id = t.installment_id and i.unit_id = u.id
  join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = u.id
  join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = u.id
  join public.patients p on p.id = pu.patient_id and p.id = t.patient_id
  join public.clinicorp_payment_snapshot s
    on s.unit_id = i.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
  cross join lateral (
    select
      nullif(split_part(btrim(regexp_replace(
        coalesce(s.raw->>'PayerName', ''), '[[:space:]]+', ' ', 'g'
      )), ' ', 1), '') as first_name,
      regexp_replace(coalesce(s.raw->>'PayerPhone', ''), '[^0-9]', '', 'g') as digits
  ) contact
  cross join lateral (
    select contact.first_name,
      case
        when contact.digits ~ '^55[1-9][0-9]{9,10}$' then contact.digits
        when contact.digits ~ '^[1-9][0-9]{9,10}$' then '55' || contact.digits
      end as phone
  ) payer
  where p_day = (now() at time zone 'America/Sao_Paulo')::date
    and p_unit_code in ('sorocaba', 'salto_de_pirapora')
    and u.code = p_unit_code and u.is_active
    and t.kind = 'payment_reminder' and t.status in ('pending', 'in_progress')
    and (p_task_id is null or t.id = p_task_id)
    and t.due_at >= (p_day::timestamp at time zone 'America/Sao_Paulo')
    and t.due_at < ((p_day + 1)::timestamp at time zone 'America/Sao_Paulo')
    and i.due_date = p_day
    and i.status in ('pending', 'processing', 'overdue')
    and pp.status = 'active' and pp.archived_at is null
    and pu.is_active and pu.settled_at is null and p.settled_at is null
    and not coalesce(p.reminder_opt_out, false) and not coalesce(pu.reminder_opt_out, false)
    and s.source_presence_checked_at >= now() - interval '24 hours'
    and s.posting_day is not null
    and btrim(s.raw->>'PostDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T.{1,30})?$'
    and length(payer.first_name) between 1 and 80 and payer.phone is not null
    and private.clinicorp_verified_open_boleto_installment(i.id)
    and not exists (
      select 1 from private.payment_reminder_dispatches d
      where d.unit_id = u.id and d.due_date = p_day and d.installment_id = i.id
    )
    and not exists (
      select 1 from public.message_events m
      where m.unit_id = u.id and m.installment_id = i.id and m.kind = 'boleto_reminder'
        and m.channel = 'whatsapp' and m.status in ('processing', 'sent', 'delivered', 'read')
        and (
          (coalesce(m.sent_at, m.scheduled_for, m.created_at) at time zone 'America/Sao_Paulo')::date = p_day
          or (m.scheduled_for at time zone 'America/Sao_Paulo')::date = p_day
        )
    );
$fn$;

create function private.get_payment_reminder_pilot_task(p_unit_code text, p_day date)
returns bigint
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select permit.task_id
  from private.payment_reminder_pilot_permit permit
  join lateral private.payment_reminder_dispatch_candidates(p_unit_code, p_day, permit.task_id) c
    on c.unit_id = permit.unit_id and c.due_date = permit.due_date
    and sha256(convert_to(c.payer_phone, 'UTF8')) = permit.payer_phone_hash
  where permit.expires_at > statement_timestamp();
$fn$;

create function private.reserve_payment_reminder_dispatch(
  p_unit_code text,
  p_day date,
  p_task_id bigint,
  p_request_id uuid,
  p_requested_by uuid,
  p_opt_in_confirmed boolean,
  p_waba_id text,
  p_phone_number_id text,
  p_payer_first_name text,
  p_payer_phone text
)
returns boolean
language plpgsql
security definer
set search_path = ''
set statement_timeout = '8s'
as $fn$
begin
  if p_request_id is null or p_requested_by is null or p_task_id is null
    or p_opt_in_confirmed is distinct from true then
    return false;
  end if;

  insert into private.payment_reminder_dispatches (
    request_id, unit_id, task_id, installment_id, due_date, requested_by, opt_in_confirmed_at,
    waba_id, phone_number_id, payer_phone_last4
  )
  select p_request_id, c.unit_id, c.task_id, c.installment_id, c.due_date, p_requested_by, now(),
    creds.waba_id, creds.phone_number_id, right(c.payer_phone, 4)
  from private.payment_reminder_dispatch_candidates(p_unit_code, p_day, p_task_id) c
  join private.payment_reminder_pilot_permit permit
    on permit.unit_id = c.unit_id and permit.task_id = c.task_id and permit.due_date = c.due_date
    and sha256(convert_to(c.payer_phone, 'UTF8')) = permit.payer_phone_hash
    and permit.expires_at > statement_timestamp()
  join public.profile_units membership on membership.unit_id = c.unit_id and membership.user_id = p_requested_by
  join public.profiles actor on actor.user_id = membership.user_id
    and actor.is_active and actor.role <> 'suporte' and actor.operational_area is distinct from 'support'
    and (actor.role in ('gestora', 'ceo') or actor.operational_area = 'reminders')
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
  for share of permit
  on conflict do nothing;

  return found;
end;
$fn$;

create function private.advance_payment_reminder_dispatch(
  p_request_id uuid, p_status text, p_external_message_id text, p_error_code text
)
returns text
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_current text;
begin
  if coalesce(p_status in ('accepted', 'rejected', 'unconfirmed'), false)
    and (p_status <> 'accepted' or (
      length(p_external_message_id) <= 506 and p_external_message_id ~ '^wamid[.][A-Za-z0-9_+=/.-]+$'
    ))
    and (p_status = 'accepted' or p_external_message_id is null)
  then
    update private.payment_reminder_dispatches d
    set status = p_status,
        external_message_id = p_external_message_id,
        error_code = case when p_status <> 'accepted'
          and p_error_code ~ '^(meta_[0-9]{1,12}|submission_unconfirmed|provider_rejected)$' then p_error_code end,
        updated_at = now()
    where d.request_id = p_request_id and (
      d.status = 'submitting' or (d.status = 'unconfirmed' and p_status = 'accepted')
    )
    returning d.status into v_current;

    if found then
      return v_current;
    end if;
  end if;

  -- A callback can already have advanced an accepted Graph request.
  select d.status into v_current
  from private.payment_reminder_dispatches d where d.request_id = p_request_id;
  return v_current;
end;
$fn$;

create function private.apply_payment_reminder_delivery_status(
  p_waba_id text, p_phone_number_id text, p_external_message_id text,
  p_status text, p_occurred_at timestamptz, p_callback_id uuid, p_error_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_rank integer := private.whatsapp_delivery_rank(p_status);
  v_error_code text := case when p_error_code ~ '^[0-9]{1,12}$' then p_error_code end;
begin
  if v_rank = 0 or p_occurred_at is null or not isfinite(p_occurred_at)
    or p_external_message_id is null or length(p_external_message_id) > 506
    or p_external_message_id !~ '^wamid[.][A-Za-z0-9_+=/.-]+$'
    or p_waba_id is null or p_phone_number_id is null then
    return;
  end if;

  update private.payment_reminder_dispatches d
  set external_message_id = p_external_message_id,
      status = p_status,
      provider_at = case when d.status = p_status then least(d.provider_at, p_occurred_at) else p_occurred_at end,
      error_code = case when p_status = 'failed' then coalesce(v_error_code, d.error_code) end,
      updated_at = now()
  where d.waba_id = p_waba_id and d.phone_number_id = p_phone_number_id
    and (
      (p_callback_id is not null and d.request_id = p_callback_id
        and (d.external_message_id is null or d.external_message_id = p_external_message_id))
      or (p_callback_id is null and d.external_message_id = p_external_message_id)
    )
    and d.status in ('submitting', 'accepted', 'unconfirmed', 'sent', 'failed', 'delivered', 'read')
    and private.whatsapp_delivery_rank(d.status) <= v_rank
    and (d.status <> p_status or d.external_message_id is null
      or d.provider_at is null or p_occurred_at < d.provider_at
      or (p_status = 'failed' and v_error_code is not null and d.error_code is distinct from v_error_code));
end;
$fn$;

create function private.get_payment_reminder_dispatch_status(p_unit_code text, p_day date)
returns table (
  request_id uuid, task_id bigint, installment_id bigint, status text, payer_phone_last4 text,
  external_message_id text, error_code text, provider_at timestamptz, created_at timestamptz, updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $fn$
  select d.request_id, d.task_id, d.installment_id,
    case when d.status = 'submitting' and d.updated_at < now() - interval '2 minutes'
      then 'unconfirmed' else d.status end,
    d.payer_phone_last4, d.external_message_id,
    case when d.status = 'submitting' and d.updated_at < now() - interval '2 minutes'
      then 'submission_unconfirmed' else d.error_code end,
    d.provider_at, d.created_at, d.updated_at
  from private.payment_reminder_dispatches d
  join public.units u on u.id = d.unit_id
  where u.code = p_unit_code and d.due_date = p_day
  order by d.task_id, d.request_id;
$fn$;

create function public.get_payment_reminder_dispatch_candidates(p_unit_code text, p_day date)
returns table (
  task_id bigint, installment_id bigint, clinicorp_installment_id text, clinicorp_patient_id text,
  post_date text, due_date date, expected_amount numeric, payer_first_name text, payer_phone text
)
language sql stable security invoker set search_path = ''
as $fn$
  select c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.post_date, c.due_date, c.expected_amount, c.payer_first_name, c.payer_phone
  from private.payment_reminder_dispatch_candidates(p_unit_code, p_day) c
  order by c.task_id;
$fn$;

create function public.reserve_payment_reminder_dispatch(
  p_unit_code text, p_day date, p_task_id bigint, p_request_id uuid, p_requested_by uuid, p_opt_in_confirmed boolean,
  p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text
)
returns boolean
language sql volatile security invoker set search_path = ''
as $fn$
  select private.reserve_payment_reminder_dispatch(
    p_unit_code, p_day, p_task_id, p_request_id, p_requested_by, p_opt_in_confirmed,
    p_waba_id, p_phone_number_id, p_payer_first_name, p_payer_phone
  );
$fn$;

create function public.get_payment_reminder_pilot_task(p_unit_code text, p_day date)
returns bigint
language sql stable security invoker set search_path = ''
as $fn$
  select private.get_payment_reminder_pilot_task(p_unit_code, p_day);
$fn$;

create function public.advance_payment_reminder_dispatch(
  p_request_id uuid, p_status text, p_external_message_id text default null, p_error_code text default null
)
returns text
language sql volatile security invoker set search_path = ''
as $fn$
  select private.advance_payment_reminder_dispatch(p_request_id, p_status, p_external_message_id, p_error_code);
$fn$;

create function public.apply_payment_reminder_delivery_status(
  p_waba_id text, p_phone_number_id text, p_external_message_id text,
  p_status text, p_occurred_at timestamptz, p_callback_id uuid default null, p_error_code text default null
)
returns void
language sql volatile security invoker set search_path = ''
as $fn$
  select private.apply_payment_reminder_delivery_status(
    p_waba_id, p_phone_number_id, p_external_message_id, p_status, p_occurred_at, p_callback_id, p_error_code
  );
$fn$;

create function public.get_payment_reminder_dispatch_status(p_unit_code text, p_day date)
returns table (
  request_id uuid, task_id bigint, installment_id bigint, status text, payer_phone_last4 text,
  external_message_id text, error_code text, provider_at timestamptz, created_at timestamptz, updated_at timestamptz
)
language sql stable security invoker set search_path = ''
as $fn$
  select * from private.get_payment_reminder_dispatch_status(p_unit_code, p_day);
$fn$;

revoke all on function
  private.payment_reminder_dispatch_candidates(text, date, bigint),
  private.get_payment_reminder_pilot_task(text, date),
  private.reserve_payment_reminder_dispatch(text, date, bigint, uuid, uuid, boolean, text, text, text, text),
  private.advance_payment_reminder_dispatch(uuid, text, text, text),
  private.apply_payment_reminder_delivery_status(text, text, text, text, timestamptz, uuid, text),
  private.get_payment_reminder_dispatch_status(text, date),
  public.get_payment_reminder_dispatch_candidates(text, date),
  public.get_payment_reminder_pilot_task(text, date),
  public.reserve_payment_reminder_dispatch(text, date, bigint, uuid, uuid, boolean, text, text, text, text),
  public.advance_payment_reminder_dispatch(uuid, text, text, text),
  public.apply_payment_reminder_delivery_status(text, text, text, text, timestamptz, uuid, text),
  public.get_payment_reminder_dispatch_status(text, date)
from public, anon, authenticated;

grant execute on function
  private.payment_reminder_dispatch_candidates(text, date, bigint),
  private.get_payment_reminder_pilot_task(text, date),
  private.reserve_payment_reminder_dispatch(text, date, bigint, uuid, uuid, boolean, text, text, text, text),
  private.advance_payment_reminder_dispatch(uuid, text, text, text),
  private.apply_payment_reminder_delivery_status(text, text, text, text, timestamptz, uuid, text),
  private.get_payment_reminder_dispatch_status(text, date),
  public.get_payment_reminder_dispatch_candidates(text, date),
  public.get_payment_reminder_pilot_task(text, date),
  public.reserve_payment_reminder_dispatch(text, date, bigint, uuid, uuid, boolean, text, text, text, text),
  public.advance_payment_reminder_dispatch(uuid, text, text, text),
  public.apply_payment_reminder_delivery_status(text, text, text, text, timestamptz, uuid, text),
  public.get_payment_reminder_dispatch_status(text, date)
to service_role;

notify pgrst, 'reload schema';
