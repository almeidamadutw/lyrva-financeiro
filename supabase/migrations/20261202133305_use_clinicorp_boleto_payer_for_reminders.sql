-- The payer belongs to the exact Clinicorp title. Keep the contact off patient records.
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
      or coalesce(p.reminder_opt_out, false) or coalesce(pu.reminder_opt_out, false),
    pp.status = 'active' and pp.archived_at is null,
    nullif(split_part(btrim(regexp_replace(
      coalesce(s.raw->>'PayerName', ''), '[[:space:]]+', ' ', 'g'
    )), ' ', 1), ''),
    case
      when contact.digits ~ '^55[1-9][0-9]{9,10}$' then contact.digits
      when contact.digits ~ '^[1-9][0-9]{9,10}$' then '55' || contact.digits
    end
  from public.financial_tasks t
  join public.units u on u.id = t.unit_id and u.is_active
  join public.installments i on i.id = t.installment_id and i.unit_id = t.unit_id
  join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
  join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = i.unit_id
  join public.patients p on p.id = pu.patient_id
  left join public.clinicorp_payment_snapshot s
    on s.unit_id = i.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
  cross join lateral (
    select regexp_replace(coalesce(s.raw->>'PayerPhone', ''), '[^0-9]', '', 'g') as digits
  ) contact
  where t.kind = 'payment_reminder'
    and t.status in ('pending', 'in_progress')
    and private.has_unit_access(t.unit_id)
    and (p_unit_code is null or p_unit_code in ('todas', '') or u.code = p_unit_code)
    and (p_task_ids is null or t.id = any(p_task_ids))
    and t.due_at >= (p_day::timestamp at time zone 'America/Sao_Paulo')
    and t.due_at < ((p_day + 1)::timestamp at time zone 'America/Sao_Paulo');
$fn$;

revoke all on function private.get_boleto_reminder_task_candidates(date,text,bigint[]) from public, anon, authenticated;

create or replace function public.get_boleto_reminder_preflight(p_day date, p_unit_code text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '8s'
as $fn$
declare v_report jsonb;
begin
  if auth.uid() is null or not private.current_user_active() then
    raise exception using errcode = '42501', message = 'Acesso não autorizado.';
  end if;
  if p_day is null or p_day < (now() at time zone 'America/Sao_Paulo')::date - 31
    or p_day > (now() at time zone 'America/Sao_Paulo')::date + 31 then
    return jsonb_build_object('available', false, 'reason', 'Selecione uma data no intervalo de 31 dias.');
  end if;

  select jsonb_build_object(
    'available', true, 'date', p_day,
    'totalTasks', count(*),
    'eligiblePreview', count(*) filter (
      where task_status = 'pending' and due_date = p_day and active_plan
        and not excluded and source_verified
        and payer_first_name is not null and payer_phone is not null
    ),
    'missingPhone', count(*) filter (where payer_first_name is null or payer_phone is null),
    'sourceUnverified', count(*) filter (where not source_verified),
    'excluded', count(*) filter (where excluded),
    'wrongDay', count(*) filter (where due_date <> p_day),
    'alreadyApproved', count(*) filter (where task_status = 'in_progress')
  ) into v_report
  from private.get_boleto_reminder_task_candidates(p_day, p_unit_code, null);
  return v_report;
end;
$fn$;

revoke all on function public.get_boleto_reminder_preflight(date,text) from public, anon;
grant execute on function public.get_boleto_reminder_preflight(date,text) to authenticated;

create or replace function public.get_boleto_reminder_payers(p_day date, p_task_ids bigint[])
returns table (task_id bigint, payer_first_name text, payer_phone_last4 text)
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '8s'
as $fn$
begin
  if auth.uid() is null or not private.current_user_active() then
    raise exception using errcode = '42501', message = 'Acesso não autorizado.';
  end if;
  if p_day is null or coalesce(cardinality(p_task_ids), 0) = 0
    or p_day < (now() at time zone 'America/Sao_Paulo')::date - 31
    or p_day > (now() at time zone 'America/Sao_Paulo')::date + 31 then
    return;
  end if;

  return query
  select c.task_id, c.payer_first_name, right(c.payer_phone, 4)
  from private.get_boleto_reminder_task_candidates(p_day, null, p_task_ids) c
  where c.due_date = p_day and c.active_plan and not c.excluded and c.source_verified
    and c.payer_first_name is not null and c.payer_phone is not null;
end;
$fn$;

revoke all on function public.get_boleto_reminder_payers(date,bigint[]) from public, anon;
grant execute on function public.get_boleto_reminder_payers(date,bigint[]) to authenticated;
