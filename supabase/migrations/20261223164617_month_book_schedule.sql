-- The clock only wakes the worker when an eligible report needs updating.
-- The worker rechecks leases, reminder reservations and provider cooldown.
create or replace function private.dispatch_month_books()
returns bigint language plpgsql security invoker set search_path='' as $$
declare curr date:=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date;
begin
  if not exists (select from private.clinicorp_sync_control where singleton and enabled)
    or not exists (select from private.checkout_sources s join public.units u on u.id=s.unit_id
      cross join generate_series(curr::timestamp,timestamp '2026-01-01',interval '-1 month') m(d)
      left join private.clinicorp_month_books b on b.unit_id=s.unit_id and b.period=m.d::date
      where s.enabled and u.is_active and u.code in ('sorocaba','salto_de_pirapora')
        and not exists (select from private.clinicorp_month_books used where used.unit_id=s.unit_id
          and (used.lease_until>now() or used.pause_until>now()))
        and not exists(select from private.clinicorp_sync_unit_limits l where l.unit_id=s.unit_id
          and (l.reminder_source_reserved_until>now() or (l.consecutive_failures>0 and l.next_source_at>now())))
        and (b.retry_at is null or b.retry_at<=now())
        and (b.last_error is not null or b.checked_at is null or b.checked_at<=now()-case
          when m.d::date=curr then interval '1 hour'
          when m.d=curr-interval '1 month' then interval '6 hours'
          else interval '7 days' end)) then return null; end if;
  return net.http_post(
    url:='https://mzungwfjrhauyirmjvxi.supabase.co/functions/v1/clinicorp-monthly-finance',
    headers:=jsonb_build_object('Content-Type','application/json','x-lyvra-cron-key',
      (select secret from public.system_secrets where key='clinicorp_auto_sync_key')),
    body:='{}'::jsonb,timeout_milliseconds:=60000);
end;
$$;
revoke all on function private.dispatch_month_books() from public,anon,authenticated,service_role;
select cron.schedule('lyvra_monthly_finance','* * * * *','select private.dispatch_month_books()');
