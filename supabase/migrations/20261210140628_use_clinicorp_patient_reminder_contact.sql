-- Select the Clinicorp patient profile only after confirming the title belongs to the same payer.
create or replace function private.payment_reminder_same_patient(
  p_patient_name text, p_patient_document text, p_payment jsonb
)
returns boolean
language sql immutable set search_path = ''
as $fn$
  select case
    when length(d.patient) in (11, 14) and length(payer.document) in (11, 14)
      then d.patient = payer.document
    else coalesce(nullif(private.normalize_match_text(p_payment->>'PayerName'), '') =
      nullif(private.normalize_match_text(p_patient_name), ''), false)
  end
  from (
    select regexp_replace(coalesce(p_patient_document, ''), '[^0-9]', '', 'g') as patient,
      regexp_replace(coalesce(p_payment->>'PayerDocumentNumber', ''), '[^0-9]', '', 'g') as payer_document,
      regexp_replace(coalesce(p_payment->>'PayerCPF', ''), '[^0-9]', '', 'g') as payer_cpf
  ) d
  cross join lateral (
    select case when length(d.payer_document) in (11, 14) then d.payer_document else d.payer_cpf end as document
  ) payer;
$fn$;

revoke all on function private.payment_reminder_same_patient(text, text, jsonb)
from public, anon, authenticated, service_role;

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
      t.patient_id = p.id and s.source_presence_checked_at >= now() - interval '24 hours'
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

create or replace function private.payment_reminder_dispatch_candidates(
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
    btrim(s.raw->>'PostDate'), i.due_date, i.expected_amount, recipient.first_name, contact.phone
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
  cross join lateral (
    select nullif(split_part(btrim(regexp_replace(
      coalesce(contact.full_name, ''), '[[:space:]]+', ' ', 'g'
    )), ' ', 1), '') as first_name
  ) recipient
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
    and not private.payment_reminder_daily_excluded(s.raw->>'PatientName')
    and not private.payment_reminder_daily_excluded(s.raw->>'PayerName')
    and not private.payment_reminder_daily_excluded(contact.full_name)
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

-- Only the trusted reminder worker uses this to rule out a changed payer on the live title.
create or replace function public.get_payment_reminder_patient_documents(
  p_unit_code text, p_day date, p_task_ids bigint[]
)
returns table (task_id bigint, patient_document text)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select c.task_id, nullif(regexp_replace(coalesce(p.cpf, ''), '[^0-9]', '', 'g'), '')
  from unnest(p_task_ids) as wanted(task_id)
  cross join lateral private.payment_reminder_dispatch_candidates(p_unit_code, p_day, wanted.task_id) c
  join public.financial_tasks t on t.id = c.task_id
  join public.patients p on p.id = t.patient_id
  where wanted.task_id is not null;
$fn$;

revoke all on function public.get_payment_reminder_patient_documents(text, date, bigint[])
from public, anon, authenticated, service_role;
grant execute on function public.get_payment_reminder_patient_documents(text, date, bigint[]) to service_role;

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
  left join private.payment_reminder_dispatches dispatch
    on dispatch.unit_id = t.unit_id and dispatch.installment_id = i.id and dispatch.due_date = p_day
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
