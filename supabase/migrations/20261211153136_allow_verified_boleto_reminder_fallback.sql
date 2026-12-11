-- The original title/day reservation and its evidence are kept. Only a daily
-- worker that explicitly verifies the boleto recipient may reserve an alternate.
alter table private.payment_reminder_daily_units
  add column boleto_fallback_enabled boolean not null default false;

alter table private.payment_reminder_dispatches
  add column recipient_source text not null default 'legacy',
  add column recipient_phone_hash bytea,
  add column fallback_for uuid references private.payment_reminder_dispatches (request_id) on delete restrict,
  add constraint reminder_recipient_source_check check (
    (recipient_source = 'legacy' and recipient_phone_hash is null and fallback_for is null)
    or (recipient_source in ('clinicorp_patient', 'clinicorp_boleto') and dispatch_origin = 'daily'
      and recipient_phone_hash is not null and octet_length(recipient_phone_hash) = 32
      and ((recipient_source = 'clinicorp_patient' and fallback_for is null)
        or (recipient_source = 'clinicorp_boleto' and fallback_for is not null and fallback_for <> request_id)))
  ),
  drop constraint payment_reminder_dispatches_unit_id_due_date_installment_id_key;

create unique index payment_reminder_dispatch_original_title_idx
  on private.payment_reminder_dispatches (unit_id, due_date, installment_id) where fallback_for is null;
create unique index payment_reminder_dispatch_fallback_once_idx
  on private.payment_reminder_dispatches (fallback_for) where fallback_for is not null;

-- This field is used only for the alternate destination. Its value must be
-- confirmed against the exact live title again by the Edge Function.
create function private.normalize_reminder_boleto_phone(p_value text)
returns text
language sql immutable set search_path = ''
as $fn$
  select case
    when length(trimmed.input) > 64 or trimmed.input !~ '^\+?[0-9[:space:]().-]+$' then null
    when digits.phone ~ '^55[1-9][0-9]{9,10}$' then digits.phone
    when left(trimmed.input, 1) <> '+' and digits.phone ~ '^[1-9][0-9]{9,10}$' then '55' || digits.phone
  end
  from (select btrim(p_value) as input) trimmed
  cross join lateral (select regexp_replace(trimmed.input, '[^0-9]', '', 'g') as phone) digits;
$fn$;

create function private.payment_reminder_title_contacts(p_unit_code text, p_day date, p_task_id bigint)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, posting_day date, due_date date, expected_amount numeric,
  payer_first_name text, patient_phone text, boleto_phone text, patient_document text
)
language sql stable set search_path = ''
as $fn$
  select u.id, t.id, i.id, i.clinicorp_installment_id, pu.clinicorp_patient_id,
    btrim(s.raw->>'PostDate'), s.posting_day, i.due_date, i.expected_amount, recipient.first_name, contact.phone,
    case when length(doc.patient) in (11, 14)
      and (doc.patient = doc.payer_document or doc.patient = doc.payer_cpf)
      and (length(doc.payer_document) not in (11, 14) or doc.patient = doc.payer_document)
      and (length(doc.payer_cpf) not in (11, 14) or doc.patient = doc.payer_cpf)
      then private.normalize_reminder_boleto_phone(s.raw->>'PayerPhone')
    end,
    nullif(doc.patient, '')
  from public.units u
  join public.financial_tasks t on t.unit_id = u.id
  join public.installments i on i.id = t.installment_id and i.unit_id = u.id
  join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = u.id
  join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = u.id
  join public.patients p on p.id = pu.patient_id and p.id = t.patient_id
  join public.clinicorp_payment_snapshot s
    on s.unit_id = i.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
  join private.clinicorp_patient_reminder_contacts contact
    on contact.patient_unit_id = pu.id and contact.unit_id = pu.unit_id
    and contact.clinicorp_patient_id = pu.clinicorp_patient_id
    and contact.checked_at >= statement_timestamp() - interval '8 days'
    and contact.checked_at <= statement_timestamp()
  cross join lateral (
    select nullif(split_part(btrim(regexp_replace(
      coalesce(contact.full_name, ''), '[[:space:]]+', ' ', 'g'
    )), ' ', 1), '') as first_name
  ) recipient
  cross join lateral (
    select regexp_replace(coalesce(p.cpf, ''), '[^0-9]', '', 'g') as patient,
      regexp_replace(coalesce(s.raw->>'PayerDocumentNumber', ''), '[^0-9]', '', 'g') as payer_document,
      regexp_replace(coalesce(s.raw->>'PayerCPF', ''), '[^0-9]', '', 'g') as payer_cpf
  ) doc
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
    and length(recipient.first_name) between 1 and 80 and contact.phone is not null
    and private.payment_reminder_same_patient(s.raw->>'PatientName', p.cpf, s.raw)
    and not private.payment_reminder_daily_excluded(p.full_name)
    and not private.payment_reminder_daily_excluded(s.patient_name)
    and not private.payment_reminder_daily_excluded(s.raw->>'PatientName')
    and not private.payment_reminder_daily_excluded(s.raw->>'PayerName')
    and not private.payment_reminder_daily_excluded(contact.full_name)
    and private.clinicorp_verified_open_boleto_installment(i.id)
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

-- The manual/pilot path remains patient-directory-only, with one attempt.
create or replace function private.payment_reminder_dispatch_candidates(
  p_unit_code text, p_day date, p_task_id bigint default null
)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, due_date date, expected_amount numeric,
  payer_first_name text, payer_phone text
)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select c.unit_id, c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.post_date, c.due_date, c.expected_amount, c.payer_first_name, c.patient_phone
  from private.payment_reminder_title_contacts(p_unit_code, p_day, p_task_id) c
  where not exists (
    select 1 from private.payment_reminder_dispatches d
    where d.unit_id = c.unit_id and d.due_date = c.due_date and d.installment_id = c.installment_id
      and d.fallback_for is null
  );
$fn$;

create function private.payment_reminder_daily_recipients(p_unit_code text, p_day date, p_task_id bigint)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, due_date date, expected_amount numeric,
  payer_first_name text, payer_phone text, payer_phone_source text, fallback_for uuid, patient_document text
)
language sql stable set search_path = ''
as $fn$
  select c.unit_id, c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.posting_day::text, c.due_date, c.expected_amount, c.payer_first_name, recipient.phone,
    recipient.phone_source, original.request_id, c.patient_document
  from private.payment_reminder_title_contacts(p_unit_code, p_day, p_task_id) c
  left join private.payment_reminder_daily_units config on config.unit_id = c.unit_id
  left join private.payment_reminder_dispatches original
    on original.unit_id = c.unit_id and original.due_date = c.due_date
    and original.installment_id = c.installment_id and original.fallback_for is null
  cross join lateral (
    select c.patient_phone as phone, 'clinicorp_patient'::text as phone_source
    where original.request_id is null
    union all
    select c.boleto_phone, 'clinicorp_boleto'::text
    where config.boleto_fallback_enabled and c.boleto_phone is not null
      and original.dispatch_origin = 'daily' and original.recipient_source = 'clinicorp_patient'
      and original.status = 'failed' and original.error_code = '131026'
      and original.external_message_id is not null and original.provider_at is not null
      and isfinite(original.provider_at) and original.provider_at >= date_trunc('second', original.created_at)
      and (original.provider_at at time zone 'America/Sao_Paulo')::date = c.due_date
      and original.recipient_phone_hash <> sha256(convert_to(c.boleto_phone, 'UTF8'))
      and not exists (
        select 1 from private.payment_reminder_dispatches alternate where alternate.fallback_for = original.request_id
      )
  ) recipient;
$fn$;

create or replace function private.payment_reminder_daily_candidates(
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
    c.post_date, c.due_date, c.expected_amount, c.payer_first_name, c.payer_phone
  from private.payment_reminder_daily_recipients(p_unit_code, p_day, p_task_id) c;
$fn$;

-- The older document RPC remains unchanged for manual/pilot runs. This RPC
-- also checks the chosen source and normalized phone before live verification.
create function public.get_payment_reminder_recipient_verification(p_unit_code text, p_day date, p_task_ids bigint[])
returns table (task_id bigint, patient_document text, payer_phone_source text, payer_phone text)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select c.task_id, c.patient_document, c.payer_phone_source, c.payer_phone
  from unnest(p_task_ids) as wanted(task_id)
  cross join lateral private.payment_reminder_daily_recipients(p_unit_code, p_day, wanted.task_id) c
  where wanted.task_id is not null;
$fn$;

create or replace function private.payment_reminder_daily_group(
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
    from private.payment_reminder_daily_recipients(p_unit_code, p_day, p_task_id) c
    left join private.payment_reminder_daily_checks q
      on q.unit_id = c.unit_id and q.due_date = c.due_date and q.task_id = c.task_id
    where not p_apply_queue or q.task_id is null
      or (q.outcome in ('retry', 'checking') and q.available_at <= statement_timestamp())
      or (q.outcome = 'reserved' and c.fallback_for is not null)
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

create or replace function private.claim_payment_reminder_daily_batch(p_unit_code text, p_day date, p_run_id uuid)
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
      -- The queue only returns a reserved check again for a proven alternate.
      where q.outcome = 'reserved' or (q.outcome in ('checking', 'retry') and q.available_at <= statement_timestamp())
    returning q.task_id
  )
  select c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.post_date, c.due_date, c.expected_amount, c.payer_first_name, c.payer_phone
  from batch c join claimed a on a.task_id = c.task_id;
end;
$fn$;

create function private.reserve_payment_reminder_daily_dispatch(
  p_unit_code text, p_day date, p_task_id bigint, p_run_id uuid, p_request_id uuid,
  p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text, p_payer_phone_source text
)
returns boolean
language plpgsql security definer set search_path = '' set statement_timeout = '8s'
as $fn$
declare
  v_unit_id bigint;
begin
  if p_task_id is null or p_run_id is null or p_request_id is null
    or (p_payer_phone_source is not null and p_payer_phone_source not in ('clinicorp_patient', 'clinicorp_boleto')) then
    return false;
  end if;

  if p_payer_phone_source = 'clinicorp_boleto' then
    -- Serialize against a delivery/read webhook while confirming the original
    -- failure and the alternate are still eligible at the time of reservation.
    perform 1
    from private.payment_reminder_dispatches original
    join public.financial_tasks task on task.installment_id = original.installment_id
      and task.unit_id = original.unit_id and task.id = p_task_id
    join public.units u on u.id = original.unit_id and u.code = p_unit_code
    where original.due_date = p_day and original.fallback_for is null
    for update of original;
  end if;

  insert into private.payment_reminder_dispatches as d (
    request_id, unit_id, task_id, installment_id, due_date, requested_by, opt_in_confirmed_at,
    waba_id, phone_number_id, payer_phone_last4, dispatch_origin, daily_authorization_id,
    recipient_source, recipient_phone_hash, fallback_for
  )
  select p_request_id, c.unit_id, c.task_id, c.installment_id, c.due_date, null, active.authorized_at,
    creds.waba_id, creds.phone_number_id, right(c.payer_phone, 4), 'daily', active.authorization_id,
    c.payer_phone_source, sha256(convert_to(c.payer_phone, 'UTF8')), c.fallback_for
  from private.payment_reminder_daily_recipients(p_unit_code, p_day, p_task_id) c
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
    and c.payer_phone_source = coalesce(p_payer_phone_source, 'clinicorp_patient')
    and (c.payer_phone_source = 'clinicorp_patient' or config.boleto_fallback_enabled)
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

create or replace function private.reserve_payment_reminder_daily_dispatch(
  p_unit_code text, p_day date, p_task_id bigint, p_run_id uuid, p_request_id uuid,
  p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text
)
returns boolean
language sql volatile set search_path = ''
as $fn$
  select private.reserve_payment_reminder_daily_dispatch(p_unit_code, p_day, p_task_id, p_run_id,
    p_request_id, p_waba_id, p_phone_number_id, p_payer_first_name, p_payer_phone, 'clinicorp_patient');
$fn$;

create function public.reserve_payment_reminder_daily_dispatch(
  p_unit_code text, p_day date, p_task_id bigint, p_run_id uuid, p_request_id uuid,
  p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text, p_payer_phone_source text
)
returns boolean
language sql volatile set search_path = ''
as $fn$
  select private.reserve_payment_reminder_daily_dispatch(p_unit_code, p_day, p_task_id, p_run_id,
    p_request_id, p_waba_id, p_phone_number_id, p_payer_first_name, p_payer_phone, p_payer_phone_source);
$fn$;

create or replace function public.get_payment_reminder_dispatch_overview(p_day date, p_unit_code text default null)
returns table (task_id bigint, status text)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select t.id, case
    when dispatch.status = 'submitting' and dispatch.updated_at < now() - interval '2 minutes' then 'unconfirmed'
    when dispatch.request_id is not null then dispatch.status
    when state.reminder_excluded then 'clinicorp_reminder_excluded'
    else 'clinicorp_payer_identity_review'
  end
  from public.financial_tasks t
  join public.units u on u.id = t.unit_id and u.is_active
  join public.patients p on p.id = t.patient_id
  join public.installments i on i.id = t.installment_id and i.unit_id = t.unit_id
  left join public.clinicorp_payment_snapshot s
    on s.unit_id = t.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
  left join private.payment_reminder_dispatches original
    on original.unit_id = t.unit_id and original.installment_id = i.id and original.due_date = p_day
    and original.fallback_for is null
  left join private.payment_reminder_dispatches alternate on alternate.fallback_for = original.request_id
  cross join lateral (
    select coalesce(alternate.request_id, original.request_id) as request_id,
      coalesce(alternate.status, original.status) as status,
      coalesce(alternate.updated_at, original.updated_at) as updated_at
  ) dispatch
  left join private.payment_reminder_daily_checks checked
    on checked.unit_id = t.unit_id and checked.task_id = t.id and checked.due_date = p_day
  left join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
  left join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = i.unit_id
  left join private.clinicorp_patient_reminder_contacts contact
    on contact.patient_unit_id = pu.id and contact.unit_id = pu.unit_id
    and contact.clinicorp_patient_id = pu.clinicorp_patient_id
  cross join lateral (
    select coalesce(checked.outcome = 'excluded' and checked.reason = 'clinicorp_reminder_excluded', false)
        or private.payment_reminder_daily_excluded(p.full_name)
        or private.payment_reminder_daily_excluded(s.patient_name)
        or private.payment_reminder_daily_excluded(s.raw->>'PatientName')
        or private.payment_reminder_daily_excluded(s.raw->>'PayerName')
        or private.payment_reminder_daily_excluded(contact.full_name) as reminder_excluded,
      coalesce(checked.reason = 'clinicorp_payer_identity_review', false)
        or (s.raw is not null and not private.payment_reminder_same_patient(s.raw->>'PatientName', p.cpf, s.raw))
        as payer_needs_review
  ) state
  where private.current_user_active() and private.has_unit_access(u.id)
    and (p_unit_code is null or u.code = p_unit_code)
    and p_day between (now() at time zone 'America/Sao_Paulo')::date - 31
      and (now() at time zone 'America/Sao_Paulo')::date + 31
    and t.kind = 'payment_reminder' and i.due_date = p_day
    and t.due_at >= (p_day::timestamp at time zone 'America/Sao_Paulo')
    and t.due_at < ((p_day + 1)::timestamp at time zone 'America/Sao_Paulo')
    and (dispatch.request_id is not null or state.reminder_excluded or state.payer_needs_review);
$fn$;

revoke all on function private.normalize_reminder_boleto_phone(text),
  private.payment_reminder_title_contacts(text, date, bigint),
  private.payment_reminder_daily_recipients(text, date, bigint),
  public.get_payment_reminder_recipient_verification(text, date, bigint[]),
  private.reserve_payment_reminder_daily_dispatch(text, date, bigint, uuid, uuid, text, text, text, text, text),
  public.reserve_payment_reminder_daily_dispatch(text, date, bigint, uuid, uuid, text, text, text, text, text)
from public, anon, authenticated, service_role;

grant execute on function public.get_payment_reminder_recipient_verification(text, date, bigint[]),
  private.reserve_payment_reminder_daily_dispatch(text, date, bigint, uuid, uuid, text, text, text, text, text),
  public.reserve_payment_reminder_daily_dispatch(text, date, bigint, uuid, uuid, text, text, text, text, text)
to service_role;

notify pgrst, 'reload schema';
