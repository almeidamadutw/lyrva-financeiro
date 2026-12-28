-- Dispatcher for the read-only Clinicorp and STERYA bridge.
create or replace function private.dispatch_payable_reports() returns bigint
language plpgsql security invoker set search_path='' as $$
declare
  k text;
begin
  if not exists (
    select from private.checkout_sources s join public.units u on u.id=s.unit_id
      left join private.ap_feeds f on f.unit_id=s.unit_id
    where u.code in ('sorocaba','salto_de_pirapora') and u.is_active and s.enabled
      and (f.lease is null or f.lease<=now()) and (f.next_try is null or f.next_try<=now())
  ) then return null; end if;
  select secret into k from public.system_secrets where key='clinicorp_auto_sync_key';
  if nullif(k,'') is null then return null; end if;
  return net.http_post(
    url:='https://mzungwfjrhauyirmjvxi.supabase.co/functions/v1/clinicorp-payables',
    headers:=jsonb_build_object('Content-Type','application/json','x-lyvra-cron-key',k),
    body:='{}'::jsonb, timeout_milliseconds:=95000
  );
end;
$$;
revoke all on function private.dispatch_payable_reports() from public,anon,authenticated,service_role;
select cron.schedule('lyvra_payable_reports','*/10 * * * *','select private.dispatch_payable_reports()');
