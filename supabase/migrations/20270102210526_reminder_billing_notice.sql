-- Acrescenta um aviso de leitura sem alterar a consulta anterior ou as regras de envio.
-- A autorização e o recorte de data são os mesmos da visão já utilizada pela equipe.
create or replace function private.get_payment_reminder_dispatch_overview_v2(
  p_day date, p_unit_code text default null
)
returns table(task_id bigint, status text, meta_billing_issue boolean)
language sql stable security definer
set search_path = ''
set statement_timeout = '8s'
as $fn$
  select overview.task_id, overview.status,
    coalesce(
      overview.status in ('failed', 'rejected')
      and (case when alternate.request_id is not null then alternate.error_code
                else original.error_code end) = '131042',
      false
    )
  from public.get_payment_reminder_dispatch_overview(p_day, p_unit_code) overview
  join public.financial_tasks task on task.id = overview.task_id
  join public.units u on u.id = task.unit_id and u.is_active
  left join private.payment_reminder_dispatches original
    on overview.status in ('failed', 'rejected')
    and original.unit_id = task.unit_id and original.installment_id = task.installment_id
    and original.due_date = p_day and original.fallback_for is null
  left join private.payment_reminder_dispatches alternate
    on alternate.fallback_for = original.request_id
    and alternate.unit_id = task.unit_id and alternate.installment_id = task.installment_id
    and alternate.due_date = p_day
  where private.current_user_active() and private.has_unit_access(task.unit_id)
    and (p_unit_code is null or u.code = p_unit_code)
    and task.kind = 'payment_reminder'
    and p_day between (now() at time zone 'America/Sao_Paulo')::date - 31
      and (now() at time zone 'America/Sao_Paulo')::date + 31;
$fn$;

revoke all on function private.get_payment_reminder_dispatch_overview_v2(date, text)
  from public, anon, authenticated, service_role;
grant execute on function private.get_payment_reminder_dispatch_overview_v2(date, text) to authenticated;

create or replace function public.get_payment_reminder_dispatch_overview_v2(
  p_day date, p_unit_code text default null
)
returns table(task_id bigint, status text, meta_billing_issue boolean)
language sql stable security invoker
set search_path = ''
set statement_timeout = '8s'
as $fn$
  select * from private.get_payment_reminder_dispatch_overview_v2(p_day, p_unit_code);
$fn$;

revoke all on function public.get_payment_reminder_dispatch_overview_v2(date, text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_payment_reminder_dispatch_overview_v2(date, text) to authenticated;
