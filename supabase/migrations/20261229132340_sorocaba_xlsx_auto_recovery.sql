-- A request stuck before claim cannot have opened Clinicorp. Retry only this
-- phase on a faster schedule, without masking any previous collection errors.
alter table private.sorocaba_xlsx_state
  add column if not exists startup_failures smallint not null default 0
  check (startup_failures between 0 and 4);

-- Called with the singleton locked by dispatch, claim or finish. Never enable a
-- stopped worker or infer permission to retry from a log or HTTP response.
create or replace function private.end_sorocaba_xlsx(p_status text)
returns void language plpgsql security invoker set search_path='' as $$
declare
  ts timestamptz := clock_timestamp();
  current_run private.sorocaba_xlsx_state;
  probe boolean;
  retry_start boolean;
  delay_minutes integer;
begin
  select * into strict current_run from private.sorocaba_xlsx_state where singleton for update;
  probe := current_run.latest in ('probe_queued','probe_running');
  retry_start := current_run.enabled and current_run.failures < 3
    and current_run.latest = 'queued' and current_run.ticket_hash is null
    and current_run.requested_at is not null and p_status in ('timeout','unavailable');
  -- Timeout is detected on a later tick. Count from the original dispatch
  -- minute so detection itself doesn't add another interval to every retry.
  if retry_start then
    delay_minutes := (array[10,20,40,60])[least(current_run.startup_failures + 1,4)];
  end if;
  update private.sorocaba_xlsx_state s set
    latest=p_status, completed_at=ts, expires_at=null, token_hash=null, ticket_hash=null,
    startup_failures=case when probe then s.startup_failures
      when retry_start then least(s.startup_failures+1,4) else 0 end,
    next_try=case when retry_start
      then date_trunc('minute',s.requested_at) + make_interval(mins=>delay_minutes)
      else s.next_try end,
    failures=case when probe or retry_start then s.failures
      when p_status='success' then 0 else least(s.failures+1,3) end,
    last_success=case when not probe and p_status='success' then ts else s.last_success end,
    enabled=not probe and s.enabled
      and p_status not in ('credentials_missing','login_required','wrong_unit','authentication_failed','challenge')
      and (retry_start or p_status='success' or s.failures<2),
    history=jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'at',ts,'status',p_status,'probe',probe,'phase',s.latest,'retry_minutes',delay_minutes))) ||
      coalesce((select jsonb_agg(h.value order by h.ordinality)
        from jsonb_array_elements(s.history) with ordinality h where h.ordinality<=9),'[]'::jsonb)
    where s.singleton;
end;
$$;

revoke all on function private.end_sorocaba_xlsx(text) from public,anon,authenticated,service_role;

-- Reuse the same job, active flag and command. Normal runs still have the
-- existing 55-minute guard and an eight-minute single-use reservation.
do $schedule$
declare
  existing_job bigint;
begin
  select jobid into strict existing_job from cron.job
    where jobname='lyvra_sorocaba_xlsx' and username=current_user
      and command='select private.dispatch_sorocaba_xlsx()';
  perform cron.alter_job(job_id=>existing_job, schedule=>'7,17,27,37,47,57 * * * *');
end;
$schedule$;
