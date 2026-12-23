-- Activate only after the online index and worker have been verified. Reuse the existing internal auth.
create or replace function private.dispatch_checkout_sync()
returns bigint language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from private.checkout_sources s where s.enabled
    and coalesce(s.lease_until,'-infinity')<now() and coalesce(s.retry_at,'-infinity')<now())
    or not exists(select 1 from private.clinicorp_sync_control where singleton and enabled)
    or not exists(select 1 from pg_index where indexrelid=to_regclass('public.clinicorp_checkout_patient_idx') and indisvalid)
    or not exists(select 1 from pg_index where indexrelid=to_regclass('public.clinicorp_checkout_changed_idx') and indisvalid)
    then return null; end if;
  return net.http_post(
    url:='https://mzungwfjrhauyirmjvxi.supabase.co/functions/v1/clinicorp-checkout-sync',
    headers:=jsonb_build_object('Content-Type','application/json','x-lyvra-cron-key',
      (select secret from public.system_secrets where key='clinicorp_auto_sync_key')),
    body:='{}'::jsonb, timeout_milliseconds:=60000);
end;
$$;
revoke all on function private.dispatch_checkout_sync() from public,anon,authenticated,service_role;
select cron.schedule('lyvra_checkout_sync','*/2 * * * *','select private.dispatch_checkout_sync()');
