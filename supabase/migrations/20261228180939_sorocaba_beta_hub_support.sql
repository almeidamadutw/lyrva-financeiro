-- Only the Hub bridge calls this after validating the support flag with the
-- Hub. No client-supplied role, beta flag, unit, date or native JWT is trusted.
create or replace function public.get_sorocaba_payables_beta(
  p_subject uuid, p_session uuid, p_token text
) returns jsonb language plpgsql stable security definer
set search_path = '' set timezone = 'UTC' as $$
declare
  ts timestamptz := statement_timestamp();
  today_sp date := (ts at time zone 'America/Sao_Paulo')::date;
  first_day date := today_sp - extract(day from today_sp)::integer + 1;
  snapshot jsonb;
  captured timestamptz;
  result jsonb;
begin
  -- Require the same live native session just introspected by the bridge.
  -- The user's operational units must still match the live grant. Only the
  -- server bridge verifies global Hub support, independently of those units.
  -- This beta report always reads Sorocaba and requires that unit to be active.
  if not exists (
    select 1 from private.lyvra_hub_sessions h
    join auth.sessions a on a.id = h.session_id and a.user_id = h.subject
    join public.profiles p on p.user_id = h.subject
    where h.subject = p_subject and h.session_id = p_session and h.token_hash = p_token
      and h.revoked_at is null and h.expires_at > ts and h.lease_until > ts
      and (a.not_after is null or a.not_after > ts)
      and p.is_active and p.role = h.role and p.operational_area = h.area
      and cardinality(h.units) > 0 and private.lyvra_hub_profile_units(h.subject) = h.units
      and exists (select 1 from public.units u where u.code = 'sorocaba' and u.is_active)
  ) then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  -- The latest attempt and last valid position are independent. Never use a
  -- previous month's report as the current position after rollover in São Paulo.
  select r.captured_at, jsonb_build_object(
    'items', r.items, 'openCents', r.open_cents, 'paidCents', r.paid_cents,
    'totalCents', r.total_cents, 'paidCount', r.paid_count, 'missingSuppliers', r.missing_suppliers
  ) into captured, snapshot
  from private.sorocaba_xlsx_reports r where r.period = first_day;
  if found then
    -- The worker validator also rejects unexpected item fields, invalid
    -- dates, inconsistent totals and incorrect missing supplier counts.
    if private.valid_sorocaba_xlsx(snapshot, first_day) is not true then
      raise exception 'Invalid position' using errcode = '22023';
    end if;
    snapshot := snapshot || jsonb_build_object('period', first_day, 'capturedAt', captured);
  end if;

  select jsonb_build_object(
    'unit', 'sorocaba', 'today', today_sp, 'period', first_day, 'enabled', s.enabled,
    'latest', case when s.latest in (
        'disabled', 'probe_queued', 'probe_running', 'ready', 'queued', 'running', 'success',
        'credentials_missing', 'login_required', 'wrong_unit', 'authentication_failed', 'challenge',
        'invalid_report', 'collection_failed', 'wrong_total', 'timeout', 'unavailable'
      ) then s.latest else 'unavailable' end,
    'requestedAt', s.requested_at, 'completedAt', s.completed_at,
    'lastSuccess', s.last_success, 'nextTry', s.next_try, 'report', snapshot
  ) into strict result
  from private.sorocaba_xlsx_state s where s.singleton;
  return result;
end;
$$;

revoke all on function public.get_sorocaba_payables_beta(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.get_sorocaba_payables_beta(uuid,uuid,text) to service_role;
