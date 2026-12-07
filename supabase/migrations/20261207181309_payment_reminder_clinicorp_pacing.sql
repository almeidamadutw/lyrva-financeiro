-- Keep reminder lookups in the financial sync's per-unit pacing and cooldown.
alter table private.clinicorp_sync_unit_limits
  add column if not exists reminder_source_reserved_until timestamptz;

create or replace function private.reserve_payment_reminder_source_read(p_unit_code text)
returns boolean language plpgsql security definer set search_path = '' as $function$
declare
  v_unit_id bigint;
  v_now timestamptz;
  v_until timestamptz;
begin
  perform private.require_clinicorp_service();

  select u.id into v_unit_id from public.units u where u.code = p_unit_code and u.is_active;
  if not found then return false; end if;

  -- The same lock orders reminder reservations and financial sync job claims.
  perform 1 from private.clinicorp_sync_control where singleton for update;
  if not found then return false; end if;

  if exists (
    select 1 from private.clinicorp_sync_days j
    where j.unit_id = v_unit_id and j.status = 'working' and j.phase = 'fetch'
      and j.lease_until > clock_timestamp()
  ) then
    return false;
  end if;

  insert into private.clinicorp_sync_unit_limits (unit_id)
  values (v_unit_id) on conflict (unit_id) do nothing;

  perform 1 from private.clinicorp_sync_unit_limits where unit_id = v_unit_id for update;
  v_now := clock_timestamp();
  v_until := v_now + interval '30 seconds';
  update private.clinicorp_sync_unit_limits
  set next_source_at = v_until, reminder_source_reserved_until = v_until, updated_at = v_now
  where unit_id = v_unit_id and next_source_at <= v_now;
  return found;
end;
$function$;

create or replace function private.record_payment_reminder_source_result(
  p_unit_code text, p_status integer, p_retry_after_seconds integer
)
returns boolean language plpgsql security definer set search_path = '' as $function$
declare
  v_limits private.clinicorp_sync_unit_limits%rowtype;
  v_now timestamptz;
  v_failures integer;
  v_delay_seconds integer;
  v_accept_status boolean;
begin
  perform private.require_clinicorp_service();
  if p_status is null or p_status < 0 or p_status > 599 then
    raise exception using errcode = '22023', message = 'Situação HTTP inválida.';
  end if;

  select limits.* into v_limits
  from private.clinicorp_sync_unit_limits limits
  join public.units u on u.id = limits.unit_id
  where u.code = p_unit_code
  for update of limits;
  if not found or v_limits.reminder_source_reserved_until is null then return false; end if;

  v_now := clock_timestamp();
  v_failures := v_limits.consecutive_failures + 1;
  v_delay_seconds := case
    when p_status = 429 then least(1800, 120 * power(2, least(v_failures - 1, 4)))::integer
    when p_status in (401, 403) then 900
    when p_status = 0 or p_status >= 500 then least(600, 30 * power(2, least(v_failures - 1, 5)))::integer
    else 30
  end;
  v_delay_seconds := greatest(v_delay_seconds, least(greatest(coalesce(p_retry_after_seconds, 0), 0), 604800));

  -- A late success cannot clear a failure or a longer pause imposed by the sync.
  v_accept_status := p_status <> 200 or (
    v_limits.reminder_source_reserved_until > v_now
    and v_limits.next_source_at <= v_limits.reminder_source_reserved_until
  );
  update private.clinicorp_sync_unit_limits
  set consecutive_failures = case
        when not v_accept_status then consecutive_failures
        when p_status = 200 then 0
        else v_failures
      end,
      last_status = case when v_accept_status then p_status else last_status end,
      next_source_at = greatest(next_source_at, v_now + make_interval(secs => v_delay_seconds)),
      reminder_source_reserved_until = null,
      updated_at = v_now
  where unit_id = v_limits.unit_id;

  return true;
end;
$function$;

create or replace function public.reserve_payment_reminder_source_read(p_unit_code text)
returns boolean language sql security invoker set search_path = '' as $function$
  select private.reserve_payment_reminder_source_read(p_unit_code);
$function$;

create or replace function public.record_payment_reminder_source_result(
  p_unit_code text, p_status integer, p_retry_after_seconds integer
)
returns boolean language sql security invoker set search_path = '' as $function$
  select private.record_payment_reminder_source_result(p_unit_code, p_status, p_retry_after_seconds);
$function$;

revoke all on function private.reserve_payment_reminder_source_read(text) from public, anon, authenticated;
revoke all on function private.record_payment_reminder_source_result(text, integer, integer) from public, anon, authenticated;
revoke all on function public.reserve_payment_reminder_source_read(text) from public, anon, authenticated;
revoke all on function public.record_payment_reminder_source_result(text, integer, integer) from public, anon, authenticated;
grant execute on function private.reserve_payment_reminder_source_read(text) to service_role;
grant execute on function private.record_payment_reminder_source_result(text, integer, integer) to service_role;
grant execute on function public.reserve_payment_reminder_source_read(text) to service_role;
grant execute on function public.record_payment_reminder_source_result(text, integer, integer) to service_role;
