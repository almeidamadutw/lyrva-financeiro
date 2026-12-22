-- Keep the per-unit Clinicorp limits and leases. Schedule reads only, never WhatsApp.
set local lock_timeout = '4s';

create or replace function private.can_approve_reminder_payer(p_unit_id bigint)
returns boolean language sql stable set search_path = ''
as $fn$
  select private.current_user_active() and private.has_unit_access(p_unit_id) and exists (
    select 1 from public.profiles actor join public.profile_units membership on membership.user_id = actor.user_id
    where actor.user_id = auth.uid() and actor.is_active and membership.unit_id = p_unit_id
      and actor.role = 'membro' and actor.operational_area in ('financeiro','reminders','collections','invoices')
  );
$fn$;

create or replace function private.queue_due_reminder_payments(
  p_task_id bigint default null, p_unit_code text default null, p_day date default null
)
returns integer language plpgsql security definer set search_path = '' set statement_timeout = '10s'
as $fn$
declare
  today date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  queued integer;
begin
  insert into private.clinicorp_sync_days as j (unit_id, posting_day, priority, refresh_requested_at)
  select distinct t.unit_id, s.posting_day, 290, statement_timestamp()
  from public.financial_tasks t
  join public.units u on u.id = t.unit_id and u.is_active and u.code in ('sorocaba','salto_de_pirapora')
  join public.installments i on i.id = t.installment_id and i.unit_id = t.unit_id
  join public.clinicorp_payment_snapshot s on s.unit_id = i.unit_id
    and s.clinicorp_payment_id = i.clinicorp_installment_id
  where t.kind = 'payment_reminder' and t.status in ('pending','in_progress')
    and t.due_at >= coalesce(p_day, today)::timestamp at time zone 'America/Sao_Paulo'
    and t.due_at < coalesce(p_day + 1, today + 3)::timestamp at time zone 'America/Sao_Paulo'
    and i.source = 'clinicorp'
    and ((p_task_id is null and i.due_date between today and today + 2)
      or (t.id = p_task_id and u.code = p_unit_code and i.due_date = p_day and p_day between today and today + 31
        and private.can_approve_reminder_payer(t.unit_id)
        and (s.source_presence_checked_at is null or s.source_presence_checked_at < now() - interval '12 hours')))
    and i.status in ('pending','processing','overdue') and s.posting_day is not null
  on conflict (unit_id, posting_day) do update
    set priority = greatest(j.priority, excluded.priority), refresh_requested_at = excluded.refresh_requested_at,
      next_attempt_at = case when j.status in ('pending','done') then least(j.next_attempt_at, now())
        else j.next_attempt_at end,
      status = case when j.status = 'done' then 'pending' else j.status end,
      updated_at = now()
    where p_task_id is null or j.refresh_requested_at is null
      or j.refresh_requested_at < statement_timestamp() - interval '10 minutes';
  get diagnostics queued = row_count;
  return queued;
end;
$fn$;
revoke all on function private.queue_due_reminder_payments(bigint,text,date) from public, anon, authenticated, service_role;

create or replace function public.request_reminder_payment_refresh(p_task_id bigint, p_unit_code text, p_day date)
returns boolean language sql volatile security definer set search_path = ''
as $fn$
  select case when p_task_id is null or p_unit_code is null or p_day is null then false
    else private.queue_due_reminder_payments(p_task_id, p_unit_code, p_day) = 1 end;
$fn$;
revoke all on function public.request_reminder_payment_refresh(bigint,text,date) from public, anon, authenticated, service_role;
grant execute on function public.request_reminder_payment_refresh(bigint,text,date) to authenticated;

-- 06:00 and 18:00 America/Sao_Paulo (pg_cron in UTC).
select cron.schedule('lyvra_reminder_payment_refresh', '0 9,21 * * *',
  'select private.queue_due_reminder_payments()');

-- Each decision is scoped to exactly one title and its verified contact. No raw
-- CPF or full phone is copied into the ledger or returned to the browser.
create table if not exists private.payment_reminder_payer_approvals (
  id uuid primary key default gen_random_uuid(),
  unit_id bigint not null references public.units(id),
  task_id bigint not null,
  installment_id bigint not null,
  due_date date not null,
  review_key text not null check (review_key ~ '^[0-9a-f]{64}$'),
  patient_phone_last4 text not null check (patient_phone_last4 ~ '^[0-9]{4}$'),
  approved_by uuid not null,
  approved_at timestamptz not null default statement_timestamp(),
  unique(unit_id, task_id, installment_id, due_date, review_key)
);
alter table private.payment_reminder_payer_approvals enable row level security;
revoke all on private.payment_reminder_payer_approvals from public, anon, authenticated, service_role;
alter table private.payment_reminder_dispatches add column if not exists payer_approval_id uuid
  references private.payment_reminder_payer_approvals(id) on delete restrict;

-- Share all checks with the normal and pilot paths. A mismatch never makes
-- these paths eligible. Only the daily worker can use a specific approval.
create or replace function private.payment_reminder_title_options(p_unit_code text, p_day date, p_task_id bigint)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, posting_day date, due_date date, expected_amount numeric,
  payer_first_name text, patient_phone text, boleto_phone text, patient_document text,
  same_patient boolean, payer_identity jsonb, review_key text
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
    nullif(doc.patient, ''),
    private.payment_reminder_same_patient(s.raw->>'PatientName', p.cpf, s.raw),
    identity_fields.payer,
    encode(sha256(convert_to(jsonb_build_array(u.id, t.id, i.id, p.id, pu.id, i.clinicorp_installment_id,
      pu.clinicorp_patient_id, s.posting_day, i.due_date, i.expected_amount, doc.patient,
      contact.full_name, contact.phone, identity_fields.payer)::text, 'UTF8')), 'hex')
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
  cross join lateral (
    select jsonb_build_object('PatientName', s.raw->>'PatientName', 'PayerName', s.raw->>'PayerName',
      'PayerDocumentNumber', s.raw->>'PayerDocumentNumber', 'PayerCPF', s.raw->>'PayerCPF',
      'PayerPhone', s.raw->>'PayerPhone') as payer
  ) identity_fields
  where p_day between (now() at time zone 'America/Sao_Paulo')::date
    and (now() at time zone 'America/Sao_Paulo')::date + 31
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
    and s.source_presence_checked_at between statement_timestamp() - interval '12 hours' and statement_timestamp()
    and s.posting_day is not null
    and btrim(s.raw->>'PostDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T.{1,30})?$'
    and length(recipient.first_name) between 1 and 80 and contact.phone is not null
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

create or replace function private.payment_reminder_title_contacts(p_unit_code text, p_day date, p_task_id bigint)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, posting_day date, due_date date, expected_amount numeric,
  payer_first_name text, patient_phone text, boleto_phone text, patient_document text
)
language sql stable set search_path = ''
as $fn$
  select c.unit_id, c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.post_date, c.posting_day, c.due_date, c.expected_amount, c.payer_first_name, c.patient_phone,
    c.boleto_phone, c.patient_document
  from private.payment_reminder_title_options(p_unit_code, p_day, p_task_id) c
  where p_day = (now() at time zone 'America/Sao_Paulo')::date and c.same_patient;
$fn$;

create or replace function private.payment_reminder_payer_reviews(p_unit_code text, p_day date, p_task_id bigint)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, due_date date, expected_amount numeric,
  payer_first_name text, patient_phone text, patient_document text, payer_identity jsonb,
  review_key text, approval_id uuid, approved_at timestamptz
)
language sql stable set search_path = ''
as $fn$
  select c.unit_id, c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.posting_day::text, c.due_date, c.expected_amount, c.payer_first_name, c.patient_phone,
    c.patient_document, c.payer_identity, c.review_key, a.id, a.approved_at
  from private.payment_reminder_title_options(p_unit_code, p_day, p_task_id) c
  join private.payment_reminder_daily_units cfg on cfg.unit_id = c.unit_id and cfg.enabled
    and cfg.starts_on <= p_day and (statement_timestamp() at time zone 'America/Sao_Paulo') < p_day + cfg.ends_at
  left join private.payment_reminder_payer_approvals a
    on a.unit_id = c.unit_id and a.task_id = c.task_id and a.installment_id = c.installment_id
    and a.due_date = c.due_date and a.review_key = c.review_key
  where not c.same_patient and c.patient_phone ~ '^55[1-9][0-9]{9,10}$'
    and nullif(btrim(c.payer_identity->>'PayerName'), '') is not null
    and nullif(btrim(c.payer_identity->>'PatientName'), '') is not null
    and not exists (select 1 from private.payment_reminder_dispatches d
      where d.unit_id = c.unit_id and d.due_date = c.due_date and d.installment_id = c.installment_id)
    and not exists (select 1 from private.payment_reminder_daily_checks q
      where q.unit_id = c.unit_id and q.due_date = c.due_date and q.task_id = c.task_id
        and q.outcome in ('excluded','reserved'));
$fn$;

create or replace function public.get_payment_reminder_payer_reviews(p_day date, p_unit_code text default null)
returns table(task_id bigint, payer_name text, patient_first_name text, patient_phone_last4 text,
  review_key text, approved_at timestamptz)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select r.task_id, left(btrim(r.payer_identity->>'PayerName'), 120),
    r.payer_first_name, right(r.patient_phone, 4), r.review_key, r.approved_at
  from public.units u
  cross join lateral private.payment_reminder_payer_reviews(u.code, p_day, null) r
  where u.is_active and (p_unit_code is null or u.code = p_unit_code)
    and private.can_approve_reminder_payer(u.id);
$fn$;

create or replace function public.approve_payment_reminder_payer(
  p_task_id bigint, p_unit_code text, p_day date, p_review_key text, p_consent boolean
)
returns boolean language plpgsql security definer set search_path = '' set statement_timeout = '8s'
as $fn$
declare
  v_unit bigint;
begin
  if p_consent is distinct from true or p_task_id is null or p_review_key is null then return false; end if;
  select t.unit_id into v_unit from public.financial_tasks t
  join public.units u on u.id = t.unit_id and u.is_active and u.code = p_unit_code
  where t.id = p_task_id and t.kind = 'payment_reminder' and private.can_approve_reminder_payer(t.unit_id)
  for update of t;
  if not found then return false; end if;

  insert into private.payment_reminder_payer_approvals(
    unit_id, task_id, installment_id, due_date, review_key, patient_phone_last4, approved_by
  )
  select r.unit_id, r.task_id, r.installment_id, r.due_date, r.review_key, right(r.patient_phone, 4), auth.uid()
  from private.payment_reminder_payer_reviews(p_unit_code, p_day, p_task_id) r
  where r.unit_id = v_unit and r.review_key = p_review_key and r.approval_id is null
  on conflict do nothing;
  return found;
end;
$fn$;

create or replace function private.payment_reminder_daily_targets(p_unit_code text, p_day date, p_task_id bigint)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, due_date date, expected_amount numeric,
  payer_first_name text, payer_phone text, payer_phone_source text, fallback_for uuid, patient_document text, approval_id uuid, approved_payer jsonb
)
language sql stable set search_path = ''
as $fn$
  select c.unit_id, c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.posting_day::text, c.due_date, c.expected_amount, c.payer_first_name, recipient.phone,
    recipient.phone_source, original.request_id, c.patient_document, null::uuid, null::jsonb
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
  ) recipient
  union all
  select r.unit_id, r.task_id, r.installment_id, r.clinicorp_installment_id, r.clinicorp_patient_id,
    r.post_date, r.due_date, r.expected_amount, r.payer_first_name, r.patient_phone,
    'clinicorp_patient', null::uuid, r.patient_document, r.approval_id, r.payer_identity
  from private.payment_reminder_payer_reviews(p_unit_code, p_day, p_task_id) r
  where r.approval_id is not null and p_day = (now() at time zone 'America/Sao_Paulo')::date;
$fn$;

create or replace function private.payment_reminder_daily_recipients(p_unit_code text, p_day date, p_task_id bigint)
returns table (
  unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
  clinicorp_patient_id text, post_date text, due_date date, expected_amount numeric,
  payer_first_name text, payer_phone text, payer_phone_source text, fallback_for uuid, patient_document text
)
language sql stable set search_path = ''
as $fn$
  select c.unit_id, c.task_id, c.installment_id, c.clinicorp_installment_id, c.clinicorp_patient_id,
    c.post_date, c.due_date, c.expected_amount, c.payer_first_name, c.payer_phone,
    c.payer_phone_source, c.fallback_for, c.patient_document
  from private.payment_reminder_daily_targets(p_unit_code, p_day, p_task_id) c;
$fn$;

create or replace function public.get_payment_reminder_target_verification(p_unit_code text, p_day date, p_task_ids bigint[])
returns table (task_id bigint, patient_document text, payer_phone_source text, payer_phone text,
  approval_id uuid, approved_payer jsonb)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select c.task_id, c.patient_document, c.payer_phone_source, c.payer_phone, c.approval_id, c.approved_payer
  from unnest(p_task_ids) as wanted(task_id)
  cross join lateral private.payment_reminder_daily_targets(p_unit_code, p_day, wanted.task_id) c
  where wanted.task_id is not null;
$fn$;

create or replace function public.reserve_verified_reminder_daily_dispatch(
  p_unit_code text, p_day date, p_task_id bigint, p_run_id uuid, p_request_id uuid,
  p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text, p_payer_phone_source text, p_approval_id uuid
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
    recipient_source, recipient_phone_hash, fallback_for, payer_approval_id
  )
  select p_request_id, c.unit_id, c.task_id, c.installment_id, c.due_date, null, active.authorized_at,
    creds.waba_id, creds.phone_number_id, right(c.payer_phone, 4), 'daily', active.authorization_id,
    c.payer_phone_source, sha256(convert_to(c.payer_phone, 'UTF8')), c.fallback_for, c.approval_id
  from private.payment_reminder_daily_targets(p_unit_code, p_day, p_task_id) c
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
  where c.approval_id is not distinct from p_approval_id
    and c.payer_phone = p_payer_phone and c.payer_first_name = p_payer_first_name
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
  p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text, p_payer_phone_source text
)
returns boolean
language sql volatile security definer set search_path = ''
as $fn$
  select public.reserve_verified_reminder_daily_dispatch(p_unit_code, p_day, p_task_id, p_run_id, p_request_id,
    p_waba_id, p_phone_number_id, p_payer_first_name, p_payer_phone, p_payer_phone_source, null);
$fn$;

-- Keep the simulation and the daily eligibility checks on the same freshness limit.
create or replace function private.get_boleto_reminder_task_candidates(
  p_day date, p_unit_code text, p_task_ids bigint[]
)
returns table (
  task_id bigint,
  task_status text,
  due_date date,
  source_verified boolean,
  excluded boolean,
  active_plan boolean,
  payer_first_name text,
  payer_phone text
)
language sql
stable
security invoker
set search_path = ''
as $fn$
  select t.id, t.status, i.due_date,
    coalesce(
      t.patient_id = p.id and s.source_presence_checked_at between statement_timestamp() - interval '12 hours' and statement_timestamp()
      and private.clinicorp_verified_open_boleto_installment(i.id),
      false
    ),
    not pu.is_active or pu.settled_at is not null or p.settled_at is not null
      or coalesce(p.reminder_opt_out, false) or coalesce(pu.reminder_opt_out, false)
      or private.payment_reminder_daily_excluded(p.full_name)
      or private.payment_reminder_daily_excluded(s.raw->>'PatientName')
      or private.payment_reminder_daily_excluded(s.raw->>'PayerName')
      or private.payment_reminder_daily_excluded(contact.full_name)
      or (s.raw is not null and not private.payment_reminder_same_patient(s.raw->>'PatientName', p.cpf, s.raw)),
    pp.status = 'active' and pp.archived_at is null,
    nullif(split_part(btrim(regexp_replace(
      coalesce(contact.full_name, ''), '[[:space:]]+', ' ', 'g'
    )), ' ', 1), ''),
    contact.phone
  from public.financial_tasks t
  join public.units u on u.id = t.unit_id and u.is_active
  join public.installments i on i.id = t.installment_id and i.unit_id = t.unit_id
  join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
  join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = i.unit_id
  join public.patients p on p.id = pu.patient_id
  left join public.clinicorp_payment_snapshot s
    on s.unit_id = i.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
  left join private.clinicorp_patient_reminder_contacts contact
    on contact.patient_unit_id = pu.id and contact.unit_id = pu.unit_id
    and contact.clinicorp_patient_id = pu.clinicorp_patient_id
    and contact.checked_at >= statement_timestamp() - interval '8 days'
  where t.kind = 'payment_reminder'
    and t.status in ('pending', 'in_progress')
    and private.has_unit_access(t.unit_id)
    and (p_unit_code is null or p_unit_code in ('todas', '') or u.code = p_unit_code)
    and (p_task_ids is null or t.id = any(p_task_ids))
    and t.due_at >= (p_day::timestamp at time zone 'America/Sao_Paulo')
    and t.due_at < ((p_day + 1)::timestamp at time zone 'America/Sao_Paulo');
$fn$;

create or replace function public.get_payment_reminder_dispatch_overview(p_day date, p_unit_code text default null)
returns table (task_id bigint, status text)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select t.id, case
    when dispatch.status = 'submitting' and dispatch.updated_at < now() - interval '2 minutes' then 'unconfirmed'
    when dispatch.request_id is not null then dispatch.status
    when checked.outcome = 'excluded' and checked.reason in ('clinicorp_paid','clinicorp_cancelled','clinicorp_not_boleto') then checked.reason
    when state.reminder_excluded then 'clinicorp_reminder_excluded'
    when state.stale and private.can_approve_reminder_payer(t.unit_id)
      then case when state.payer_needs_review then 'clinicorp_review_expired' else 'clinicorp_source_expired' end
    when state.stale then 'clinicorp_expired_readonly'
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
        as payer_needs_review,
      (p_day >= (now() at time zone 'America/Sao_Paulo')::date
        and t.status in ('pending','in_progress') and i.status in ('pending','processing','overdue')
        and s.posting_day is not null and i.source = 'clinicorp'
        and (s.source_presence_checked_at is null or s.source_presence_checked_at < now() - interval '12 hours')) as stale
  ) state
  where private.current_user_active() and private.has_unit_access(u.id)
    and (p_unit_code is null or u.code = p_unit_code)
    and p_day between (now() at time zone 'America/Sao_Paulo')::date - 31
      and (now() at time zone 'America/Sao_Paulo')::date + 31
    and t.kind = 'payment_reminder' and i.due_date = p_day
    and t.due_at >= (p_day::timestamp at time zone 'America/Sao_Paulo')
    and t.due_at < ((p_day + 1)::timestamp at time zone 'America/Sao_Paulo')
    and (dispatch.request_id is not null or state.reminder_excluded or state.payer_needs_review or state.stale
      or (checked.outcome = 'excluded' and checked.reason in ('clinicorp_paid','clinicorp_cancelled','clinicorp_not_boleto')));
$fn$;

revoke all on function private.payment_reminder_title_options(text,date,bigint),
  private.payment_reminder_payer_reviews(text,date,bigint),
  private.payment_reminder_daily_targets(text,date,bigint),
  private.can_approve_reminder_payer(bigint),
  public.get_payment_reminder_payer_reviews(date,text),
  public.approve_payment_reminder_payer(bigint,text,date,text,boolean),
  public.get_payment_reminder_target_verification(text,date,bigint[]),
  public.reserve_verified_reminder_daily_dispatch(text,date,bigint,uuid,uuid,text,text,text,text,text,uuid)
from public, anon, authenticated, service_role;

grant execute on function public.get_payment_reminder_payer_reviews(date,text),
  public.approve_payment_reminder_payer(bigint,text,date,text,boolean) to authenticated;
grant execute on function public.get_payment_reminder_target_verification(text,date,bigint[]),
  public.reserve_verified_reminder_daily_dispatch(text,date,bigint,uuid,uuid,text,text,text,text,text,uuid)
to service_role;
notify pgrst, 'reload schema';
