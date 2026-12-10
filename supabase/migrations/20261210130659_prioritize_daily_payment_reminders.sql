-- The reminder cron and the financial sync share each unit's Clinicorp quota.
-- Leave one minute for the last financial read and its cooldown before opening.
create or replace function private.payment_reminder_has_source_priority(p_unit_id bigint, p_now timestamptz)
returns boolean
language sql stable set search_path = ''
as $fn$
  select exists (
    select 1
    from private.payment_reminder_daily_units config
    join public.units u on u.id = config.unit_id and u.is_active
    join private.payment_reminder_daily_authorizations auth
      on auth.id = config.authorization_id and auth.unit_id = config.unit_id
    cross join lateral (select p_now at time zone 'America/Sao_Paulo' as local_now) clock
    where config.unit_id = p_unit_id and config.enabled and auth.authorized_at <= p_now
      and clock.local_now::date >= config.starts_on
      and clock.local_now >= clock.local_now::date + config.starts_at - interval '1 minute'
      and clock.local_now::time < config.ends_at
      and exists (select 1 from cron.job where jobname = 'lyvra_payment_reminders_daily' and active)
      and (
        exists (
          select 1 from private.payment_reminder_daily_checks q
          where q.unit_id = config.unit_id and q.due_date = clock.local_now::date
            and q.outcome = 'checking' and q.available_at > p_now
        ) or exists (
          select 1 from private.payment_reminder_daily_group(u.code, clock.local_now::date, null, true)
        )
      )
  );
$fn$;

revoke all on function private.payment_reminder_has_source_priority(bigint, timestamptz)
from public, anon, authenticated, service_role;

-- A busy source should leave the batch ready for the next cron tick, rather
-- than send it to the retry queue before a Clinicorp read can be attempted.
create or replace function private.payment_reminder_daily_available(p_unit_code text, p_day date)
returns boolean
language sql stable set search_path = ''
as $fn$
  select exists (
    select 1
    from private.payment_reminder_daily_active_unit(p_unit_code, p_day) active
    left join private.clinicorp_sync_unit_limits limits on limits.unit_id = active.unit_id
    where coalesce(limits.next_source_at, '-infinity'::timestamptz) <= statement_timestamp()
      and not exists (
        select 1 from private.clinicorp_sync_days j
        where j.unit_id = active.unit_id and j.status = 'working' and j.phase = 'fetch'
          and j.lease_until > statement_timestamp()
      ) and not exists (
        select 1 from private.payment_reminder_daily_checks q
        where q.unit_id = active.unit_id and q.due_date = p_day and q.outcome = 'checking'
          and q.available_at > statement_timestamp()
      ) and exists (
        select 1 from private.payment_reminder_daily_group(p_unit_code, p_day, null, true)
      )
  );
$fn$;

create or replace function public.claim_clinicorp_sync_job()
returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_job private.clinicorp_sync_days%rowtype;
  v_control private.clinicorp_sync_control%rowtype;
  v_token uuid;
  v_now timestamptz;
  v_reminder_priority_units bigint[];
begin
  perform private.require_clinicorp_service();
  select * into v_control from private.clinicorp_sync_control where singleton for update;
  if not v_control.enabled then return null; end if;
  if exists (
    select 1 from private.clinicorp_sync_days where status = 'working' and lease_until > clock_timestamp()
  ) then return null; end if;

  v_now := clock_timestamp();
  select array(select config.unit_id from private.payment_reminder_daily_units config
    where private.payment_reminder_has_source_priority(config.unit_id, v_now)) into v_reminder_priority_units;

  select j.* into v_job from private.clinicorp_sync_days j
    left join private.clinicorp_sync_unit_limits limits on limits.unit_id = j.unit_id
    where (j.phase <> 'fetch' or (
        j.unit_id <> all(v_reminder_priority_units)
        and coalesce(limits.next_source_at, '-infinity'::timestamptz) <= v_now
      ))
      and j.next_attempt_at <= now() and (j.status <> 'working' or j.lease_until <= v_now)
    order by
      (j.phase <> 'fetch' and j.status in ('working', 'retry')) desc,
      -- Every fifth claim reserves capacity for never-scanned history.
      (v_control.claims % 5 = 4 and j.last_success_at is null) desc,
      case when j.last_success_at is null or j.last_success_at < now() - interval '12 hours'
        or j.refresh_requested_at > coalesce(j.observed_at, '-infinity'::timestamptz)
        or (j.priority >= 300 and j.last_success_at < now() - interval '15 minutes')
        then j.priority else 0 end desc,
      (j.unit_id is distinct from v_control.last_unit_id) desc,
      j.last_success_at asc nulls first, j.next_attempt_at, j.id
    limit 1 for update of j skip locked;
  if not found then return null; end if;

  v_token := gen_random_uuid();
  update private.clinicorp_sync_days set status = 'working', lease_token = v_token,
    lease_until = clock_timestamp() + interval '2 minutes', attempts = attempts + 1,
    last_error = null, updated_at = now() where id = v_job.id;
  if v_job.phase = 'fetch' then
    insert into private.clinicorp_sync_unit_limits (unit_id, next_source_at)
      values (v_job.unit_id, clock_timestamp() + interval '30 seconds')
    on conflict (unit_id) do update set
      next_source_at = greatest(private.clinicorp_sync_unit_limits.next_source_at, excluded.next_source_at),
      updated_at = now();
  end if;
  update private.clinicorp_sync_control set last_unit_id = v_job.unit_id, claims = claims + 1 where singleton;
  return jsonb_build_object('id', v_job.id, 'unit_id', v_job.unit_id,
    'unit_code', (select code from public.units where id = v_job.unit_id), 'posting_day', v_job.posting_day,
    'phase', v_job.phase, 'lease_token', v_token, 'cursor', v_job.apply_cursor, 'returned_rows', v_job.returned_rows);
end;
$fn$;
