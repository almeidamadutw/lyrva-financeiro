-- The scheduler hands the Edge Function a short-lived, single-use capability.
-- pg_net queues request headers, so no lasting credential is put in them.
create table private.payment_reminder_daily_tokens (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  unit_code text not null check (unit_code in ('sorocaba', 'salto_de_pirapora')),
  mode text not null check (mode in ('send', 'simulate')),
  task_id bigint check (task_id > 0 and mode = 'simulate'),
  due_date date not null,
  expires_at timestamptz not null
);

alter table private.payment_reminder_daily_tokens enable row level security;
revoke all on private.payment_reminder_daily_tokens from public, anon, authenticated, service_role;

create function private.consume_payment_reminder_daily_token(
  p_token text, p_unit_code text, p_mode text, p_task_id bigint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return false; end if;

  delete from private.payment_reminder_daily_tokens token
  where token.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and token.unit_code = p_unit_code and token.mode = p_mode
    and token.task_id is not distinct from p_task_id
    and token.due_date = (now() at time zone 'America/Sao_Paulo')::date
    and token.expires_at > clock_timestamp();
  return found;
end;
$fn$;

create function public.consume_payment_reminder_daily_token(
  p_token text, p_unit_code text, p_mode text, p_task_id bigint default null
)
returns boolean
language sql
security invoker
set search_path = ''
as $fn$
  select private.consume_payment_reminder_daily_token(p_token, p_unit_code, p_mode, p_task_id);
$fn$;

create function private.enqueue_payment_reminder_daily_request(
  p_unit_code text, p_mode text, p_task_id bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_day date := (now() at time zone 'America/Sao_Paulo')::date;
  v_token text;
begin
  if p_unit_code is null or p_unit_code not in ('sorocaba', 'salto_de_pirapora')
    or p_mode is null or p_mode not in ('simulate', 'send')
    or (p_task_id is not null and (p_mode <> 'simulate' or p_task_id <= 0)) then
    return null;
  end if;

  if p_mode = 'send' and private.payment_reminder_daily_available(p_unit_code, v_day) is distinct from true then
    return null;
  end if;

  delete from private.payment_reminder_daily_tokens where expires_at <= clock_timestamp();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.payment_reminder_daily_tokens (token_hash, unit_code, mode, task_id, due_date, expires_at)
  values (sha256(convert_to(v_token, 'UTF8')), p_unit_code, p_mode, p_task_id, v_day, clock_timestamp() + interval '90 seconds');

  return net.http_post(
    url := 'https://mzungwfjrhauyirmjvxi.supabase.co/functions/v1/whatsapp-payment-reminders-daily',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
    body := jsonb_strip_nulls(jsonb_build_object('unit_code', p_unit_code, 'mode', p_mode, 'task_id', p_task_id)),
    timeout_milliseconds := 90000
  );
end;
$fn$;

revoke all on function
  private.consume_payment_reminder_daily_token(text, text, text, bigint),
  public.consume_payment_reminder_daily_token(text, text, text, bigint),
  private.enqueue_payment_reminder_daily_request(text, text, bigint)
from public, anon, authenticated, service_role;

grant execute on function
  private.consume_payment_reminder_daily_token(text, text, text, bigint),
  public.consume_payment_reminder_daily_token(text, text, text, bigint)
to service_role;

create function public.get_payment_reminder_daily_schedule()
returns table (unit_code text, enabled boolean, starts_at time, ends_at time, starts_on date)
language sql stable security definer set search_path = ''
as $fn$
  select u.code, config.enabled and config.authorization_id is not null and exists (
    select 1 from cron.job where jobname = 'lyvra_payment_reminders_daily' and active
  ), config.starts_at, config.ends_at, config.starts_on
  from private.payment_reminder_daily_units config
  join public.units u on u.id = config.unit_id and u.is_active
  where private.current_user_active() and private.has_unit_access(u.id)
  order by u.code;
$fn$;

revoke all on function public.get_payment_reminder_daily_schedule() from public, anon;
grant execute on function public.get_payment_reminder_daily_schedule() to authenticated;

create function public.get_payment_reminder_dispatch_overview(p_day date, p_unit_code text default null)
returns table (task_id bigint, status text)
language sql stable security definer set search_path = '' set statement_timeout = '8s'
as $fn$
  select t.id, case
    when dispatch.status = 'submitting' and dispatch.updated_at < now() - interval '2 minutes' then 'unconfirmed'
    when dispatch.request_id is not null then dispatch.status
    else 'clinicorp_reminder_excluded'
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
  where private.current_user_active() and private.has_unit_access(u.id)
    and (p_unit_code is null or u.code = p_unit_code)
    and p_day between (now() at time zone 'America/Sao_Paulo')::date - 31
      and (now() at time zone 'America/Sao_Paulo')::date + 31
    and t.kind = 'payment_reminder' and i.due_date = p_day
    and t.due_at >= (p_day::timestamp at time zone 'America/Sao_Paulo')
    and t.due_at < ((p_day + 1)::timestamp at time zone 'America/Sao_Paulo')
    and (dispatch.request_id is not null
      or (checked.outcome = 'excluded' and checked.reason = 'clinicorp_reminder_excluded')
      or private.payment_reminder_daily_excluded(p.full_name)
      or private.payment_reminder_daily_excluded(s.patient_name)
      or private.payment_reminder_daily_excluded(s.raw->>'PatientName')
      or private.payment_reminder_daily_excluded(s.raw->>'PayerName'));
$fn$;

revoke all on function public.get_payment_reminder_dispatch_overview(date, text) from public, anon;
grant execute on function public.get_payment_reminder_dispatch_overview(date, text) to authenticated;

-- Retrying the queue during the configured window accommodates Clinicorp's shared
-- cooldown while preserving the original due date. Units are gated separately.
select cron.alter_job(job_id := cron.schedule(
  'lyvra_payment_reminders_daily',
  '* * * * *',
  $job$select private.enqueue_payment_reminder_daily_request(code, 'send') from public.units
       where is_active and code in ('sorocaba', 'salto_de_pirapora')$job$
), active := false);

notify pgrst, 'reload schema';
