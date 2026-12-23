-- Create without blocking ongoing payment writes. This worker removes itself after confirming a valid index.
-- pg_cron runs the index command as a standalone transaction (required for CONCURRENTLY).
do $schedule$
begin
  if not exists (select 1 from pg_index where indexrelid=to_regclass('public.clinicorp_checkout_patient_idx') and indisvalid) then
    perform cron.schedule('lyvra_checkout_lookup_once','* * * * *',
      $build$create index concurrently if not exists clinicorp_checkout_patient_idx
        on public.clinicorp_payment_snapshot(unit_id,clinicorp_patient_id)
        where source_presence='present' and not cancelled and amount>0$build$);
    perform cron.schedule('lyvra_checkout_lookup_finish','* * * * *',$clean$
      do $check$
      begin
        if exists(select 1 from pg_index where indexrelid=to_regclass('public.clinicorp_checkout_patient_idx') and indisvalid)
           or exists(select 1 from cron.job_run_details d join cron.job j on j.jobid=d.jobid
                     where j.jobname='lyvra_checkout_lookup_once' and d.status='failed') then
          perform cron.unschedule('lyvra_checkout_lookup_once');
          perform cron.unschedule('lyvra_checkout_lookup_finish');
        end if;
      end;
      $check$;
    $clean$);
  end if;
end;
$schedule$;
