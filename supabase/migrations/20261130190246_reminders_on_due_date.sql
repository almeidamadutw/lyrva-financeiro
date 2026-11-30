-- Phase 1: prepare reminders on the boleto due date. No WhatsApp dispatch.
-- Preserve payment/collection state, approved work, completed history and template keys.
set local lock_timeout = '5s';
set local statement_timeout = '90s';

alter table public.units
  alter column payment_reminder_days_before set default 0;

alter table public.units
  drop constraint if exists units_payment_reminder_days_before_check;

alter table public.units
  add constraint units_payment_reminder_days_before_check
  check (payment_reminder_days_before between 0 and 30);

update public.units
set payment_reminder_days_before = 0
where code in ('sorocaba', 'salto_de_pirapora')
  and payment_reminder_days_before is distinct from 0;

create or replace function private.sync_installment_payment_reminder()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.payment_plans%rowtype;
  v_patient_id bigint;
  v_patient_name text;
  v_assignee uuid;
  v_days integer := 0;
  v_patient_blocked boolean := false;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select pp.* into v_plan
  from public.payment_plans pp
  where pp.id = new.payment_plan_id and pp.unit_id = new.unit_id;

  if not found then
    return new;
  end if;

  select p.id, p.full_name,
    (not pu.is_active or pu.settled_at is not null
      or coalesce(pu.reminder_opt_out, false)
      or coalesce(p.reminder_opt_out, false))
  into v_patient_id, v_patient_name, v_patient_blocked
  from public.patient_units pu
  join public.patients p on p.id = pu.patient_id
  where pu.id = v_plan.patient_unit_id and pu.unit_id = new.unit_id;

  select u.payment_reminder_assignee_user_id,
    coalesce(u.payment_reminder_days_before, 0)
  into v_assignee, v_days
  from public.units u
  where u.id = new.unit_id and u.is_active;

  if v_plan.source = 'clinicorp'
     and new.source = 'clinicorp'
     and new.clinicorp_source_state = 'open'
     and v_plan.status = 'active'
     and v_plan.archived_at is null
     and v_plan.payment_method = 'boleto'
     and not coalesce(v_patient_blocked, false)
     and v_assignee is not null
     and new.status in ('pending', 'processing', 'overdue')
     and new.due_date >= v_today then

    insert into public.financial_tasks (
      unit_id, patient_id, installment_id, assigned_to, title, description,
      kind, status, due_at, created_by, task_key
    ) values (
      new.unit_id, v_patient_id, new.id, v_assignee,
      'Lembrete de vencimento do boleto',
      concat(coalesce(v_patient_name, 'Paciente'), ' • vencimento ', to_char(new.due_date, 'DD/MM/YYYY')),
      'payment_reminder', 'pending',
      ((new.due_date - v_days)::timestamp at time zone 'America/Sao_Paulo'),
      coalesce(v_plan.updated_by, v_plan.created_by),
      concat('payment_reminder:', new.id)
    )
    on conflict (task_key) where task_key is not null do update
    set assigned_to = excluded.assigned_to,
        patient_id = excluded.patient_id,
        installment_id = excluded.installment_id,
        title = excluded.title,
        description = excluded.description,
        due_at = excluded.due_at,
        status = 'pending',
        updated_at = now()
    where public.financial_tasks.status in ('pending', 'cancelled')
      and row(public.financial_tasks.assigned_to, public.financial_tasks.patient_id,
        public.financial_tasks.installment_id, public.financial_tasks.title,
        public.financial_tasks.description, public.financial_tasks.due_at,
        public.financial_tasks.status)
      is distinct from row(excluded.assigned_to, excluded.patient_id,
        excluded.installment_id, excluded.title, excluded.description,
        excluded.due_at, 'pending');
  else
    update public.financial_tasks ft
    set status = 'cancelled', updated_at = now()
    where ft.task_key = concat('payment_reminder:', new.id)
      and ft.status in ('pending', 'in_progress');
  end if;

  return new;
end;
$$;

create or replace function public.get_boleto_reminder_preflight(
  p_day date, p_unit_code text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '8s'
as $$
declare v_report jsonb;
begin
  if auth.uid() is null or not private.current_user_active() then
    raise exception using errcode = '42501', message = 'Acesso não autorizado.';
  end if;
  if p_day is null or p_day < (now() at time zone 'America/Sao_Paulo')::date - 31
    or p_day > (now() at time zone 'America/Sao_Paulo')::date + 31 then
    return jsonb_build_object('available', false, 'reason', 'Selecione uma data no intervalo de 31 dias.');
  end if;

  with tasks as (
    select t.id, t.status as task_status, t.unit_id, i.id as installment_id, i.due_date,
      pu.is_active, pu.settled_at, coalesce(p.reminder_opt_out, false) as opt_out_patient,
      coalesce(pu.reminder_opt_out, false) as opt_out_unit,
      regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') as phone,
      pp.status as plan_status, pp.archived_at as plan_archived,
      private.clinicorp_verified_open_boleto_installment(i.id) as source_valid,
      s.source_presence_checked_at
    from public.financial_tasks t
    join public.units u on u.id = t.unit_id and u.is_active
    join public.installments i on i.id = t.installment_id and i.unit_id = t.unit_id
    join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
    join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = t.unit_id
    join public.patients p on p.id = pu.patient_id
    left join public.clinicorp_payment_snapshot s
      on s.unit_id = i.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
    where t.kind = 'payment_reminder'
      and t.status in ('pending', 'in_progress')
      and private.has_unit_access(t.unit_id)
      and (p_unit_code is null or p_unit_code in ('todas', '') or u.code = p_unit_code)
      and (t.due_at at time zone 'America/Sao_Paulo')::date = p_day
  ), classified as (
    select *,
      (task_status = 'pending' and due_date = p_day and plan_status = 'active'
        and plan_archived is null and is_active
        and settled_at is null and not opt_out_patient and not opt_out_unit
        and source_valid and source_presence_checked_at >= now() - interval '24 hours'
        and (phone ~ '^55[1-9][0-9]{9,10}$' or phone ~ '^[1-9][0-9]{9,10}$'))
      as technically_eligible
    from tasks
  )
  select jsonb_build_object(
    'available', true, 'date', p_day,
    'totalTasks', count(*),
    'eligiblePreview', count(*) filter (where technically_eligible),
    'missingPhone', count(*) filter (where phone !~ '^55[1-9][0-9]{9,10}$' and phone !~ '^[1-9][0-9]{9,10}$'),
    'sourceUnverified', count(*) filter (where not source_valid or source_presence_checked_at < now() - interval '24 hours' or source_presence_checked_at is null),
    'excluded', count(*) filter (where opt_out_patient or opt_out_unit or settled_at is not null or not is_active),
    'wrongDay', count(*) filter (where due_date <> p_day),
    'alreadyApproved', count(*) filter (where task_status = 'in_progress')
  ) into v_report
  from classified;
  return v_report;
end;
$$;

-- Reschedule tasks directly. Do not update installments: their other triggers
-- affect collections, fiscal obligations and Clinicorp reconciliation.
-- Only pending reminders are cancelled here; approved/completed history is kept.
update public.financial_tasks ft
set status = 'cancelled', updated_at = now()
from public.units u
where u.id = ft.unit_id
  and u.code in ('sorocaba', 'salto_de_pirapora')
  and ft.kind = 'payment_reminder' and ft.status = 'pending'
  and not exists (
    select 1
    from public.installments i
    join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
    join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = i.unit_id
    join public.patients p on p.id = pu.patient_id
    where i.id = ft.installment_id and i.unit_id = ft.unit_id
      and u.is_active and pu.is_active
      and pp.source = 'clinicorp' and i.source = 'clinicorp'
      and i.clinicorp_source_state = 'open'
      and pp.status = 'active' and pp.archived_at is null and pp.payment_method = 'boleto'
      and pu.settled_at is null
      and not coalesce(p.reminder_opt_out, false) and not coalesce(pu.reminder_opt_out, false)
      and u.payment_reminder_assignee_user_id is not null
      and i.status in ('pending', 'processing', 'overdue')
      and i.due_date >= (now() at time zone 'America/Sao_Paulo')::date
  );

insert into public.financial_tasks (
  unit_id, patient_id, installment_id, assigned_to, title, description,
  kind, status, due_at, created_by, task_key
)
select i.unit_id, p.id, i.id, u.payment_reminder_assignee_user_id,
  'Lembrete de vencimento do boleto',
  concat(coalesce(p.full_name, 'Paciente'), ' • vencimento ', to_char(i.due_date, 'DD/MM/YYYY')),
  'payment_reminder', 'pending',
  (i.due_date::timestamp at time zone 'America/Sao_Paulo'),
  coalesce(pp.updated_by, pp.created_by), concat('payment_reminder:', i.id)
from public.installments i
join public.units u on u.id = i.unit_id
join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = i.unit_id
join public.patients p on p.id = pu.patient_id
where u.code in ('sorocaba', 'salto_de_pirapora') and u.is_active and pu.is_active
  and pp.source = 'clinicorp' and i.source = 'clinicorp' and i.clinicorp_source_state = 'open'
  and pp.status = 'active' and pp.archived_at is null and pp.payment_method = 'boleto'
  and pu.settled_at is null
  and not coalesce(p.reminder_opt_out, false) and not coalesce(pu.reminder_opt_out, false)
  and u.payment_reminder_assignee_user_id is not null
  and i.status in ('pending', 'processing', 'overdue')
  and i.due_date >= (now() at time zone 'America/Sao_Paulo')::date
on conflict (task_key) where task_key is not null do update
set assigned_to = excluded.assigned_to,
    patient_id = excluded.patient_id,
    installment_id = excluded.installment_id,
    title = excluded.title,
    description = excluded.description,
    due_at = excluded.due_at,
    status = 'pending',
    updated_at = now()
where public.financial_tasks.status in ('pending', 'cancelled')
  and row(public.financial_tasks.assigned_to, public.financial_tasks.patient_id,
    public.financial_tasks.installment_id, public.financial_tasks.title,
    public.financial_tasks.description, public.financial_tasks.due_at,
    public.financial_tasks.status)
  is distinct from row(excluded.assigned_to, excluded.patient_id,
    excluded.installment_id, excluded.title, excluded.description,
    excluded.due_at, 'pending');

-- Existing privileges remain unchanged. No message_events, WhatsApp configuration,
-- cron jobs, collection deadlines or financial amounts are modified.
