CREATE OR REPLACE FUNCTION private.claim_checkout_window(p_unit_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s private.checkout_sources; start_on date; today date:=(now() at time zone 'America/Sao_Paulo')::date;
  curr date:=date_trunc('month',today)::date; token uuid:=gen_random_uuid();
begin
  select a.* into s from private.checkout_sources a join public.units u on u.id=a.unit_id
    where u.is_active and u.code=p_unit_code and a.enabled
      and coalesce(a.lease_until,'-infinity')<now() and coalesce(a.retry_at,'-infinity')<now()
      and exists(select 1 from private.clinicorp_sync_control where singleton and enabled)
      and not exists(select 1 from private.clinicorp_sync_unit_limits l where l.unit_id=a.unit_id and
        (l.reminder_source_reserved_until>now() or (l.next_source_at>now() and l.consecutive_failures>0)))
    for update of a skip locked;
  if not found then return null; end if;
  -- Load only approval windows with known active estimates once, newest first.
  -- Keep the ordinary refresh interval, leases, provider backoff and reminder priority.
  with pending as materialized (
    select distinct date_trunc('month',e.approved_on)::date as period
    from private.checkout_estimates e left join private.clinicorp_production cp on cp.estimate_id=e.id
    where e.unit_id=s.unit_id and e.active and e.unlinked_header is null and cp.estimate_id is null
  )
  select m.period into start_on from (
    select d::date as period from generate_series(curr::timestamp,timestamp '2016-01-01',interval '-1 month') d
  ) m left join private.checkout_windows w on w.unit_id=s.unit_id and w.period=m.period
  left join pending p on p.period=m.period
  where p.period is not null or w.checked_at is null or w.checked_at < now() - case
    when m.period=curr then interval '15 minutes'
    when m.period=(curr-interval '1 month')::date then interval '3 hours'
    else interval '24 hours' end
  -- Promote the previous month only if its regular refresh is overdue.
  -- Check it before older history after an outage; keep the current month first.
  order by (m.period=curr) desc, (m.period=(curr-interval '1 month')::date and (w.checked_at is null or w.checked_at<now()-interval '3 hours')) desc, (w.checked_at is null and exists (
    select 1 from private.checkout_priority q where q.unit_id=s.unit_id and q.period=m.period
  )) desc, (p.period is not null) desc, case when p.period is not null then p.period end desc, w.checked_at nulls first,m.period desc limit 1;
  if start_on is null then return null; end if;
  update private.checkout_sources set request_id=token,requested_month=start_on,lease_until=now()+interval '90 seconds' where unit_id=s.unit_id;
  return jsonb_build_object('unit',s.unit_id,'business',s.business,'token',token,'start',start_on,
    'end',least(today,(start_on+interval '1 month')::date-1));
end;
$function$;

