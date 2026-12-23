-- Create without blocking ongoing payment writes. This worker removes itself after confirming a valid index.
-- pg_cron runs the index command as a standalone transaction (required for CONCURRENTLY).
do $schedule$
begin
  if not exists (select 1 from pg_index where indexrelid=to_regclass('public.clinicorp_checkout_treatment_idx') and indisvalid) then
    perform cron.schedule('lyvra_checkout_treatment_once','* * * * *',
      $build$create index concurrently if not exists clinicorp_checkout_treatment_idx
        on public.clinicorp_payment_snapshot(unit_id,clinicorp_patient_id,
          (raw->>'TreatmentId'),(raw->>'ReceiverBusinessId')) include(amount)
        where source_presence='present' and not cancelled and amount>0
          and coalesce(raw->>'CancelInstallment','')<>'X'
          and raw->>'PaymentHeaderId' ~ '^[1-9][0-9]*$'
          and raw->>'CheckOutDate' ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}'$build$);
    perform cron.schedule('lyvra_checkout_treatment_finish','* * * * *',$clean$
      do $check$
      begin
        if exists(select 1 from pg_index where indexrelid=to_regclass('public.clinicorp_checkout_treatment_idx') and indisvalid)
           or exists(select 1 from cron.job_run_details d join cron.job j on j.jobid=d.jobid
                     where j.jobname='lyvra_checkout_treatment_once' and d.status='failed') then
          perform cron.unschedule('lyvra_checkout_treatment_once');
          perform cron.unschedule('lyvra_checkout_treatment_finish');
        end if;
      end;
      $check$;
    $clean$);
  end if;
end;
$schedule$;
