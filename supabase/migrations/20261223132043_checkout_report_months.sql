-- Look up missing months from a verified report before the general backfill.
-- The UI continues to show the start of continuous coverage, excluding isolated months.
create table if not exists private.checkout_priority(
  unit_id bigint references private.checkout_sources(unit_id),period date check(extract(day from period)=1),
  primary key(unit_id,period)
);
alter table private.checkout_priority enable row level security;
revoke all on private.checkout_priority from public,anon,authenticated,service_role;
create or replace function private.claim_checkout_window(p_unit_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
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
  select m.period into start_on from (
    select d::date as period from generate_series(curr::timestamp,timestamp '2016-01-01',interval '-1 month') d
  ) m left join private.checkout_windows w on w.unit_id=s.unit_id and w.period=m.period
  where w.checked_at is null or w.checked_at < now() - case
    when m.period=curr then interval '15 minutes'
    when m.period=(curr-interval '1 month')::date then interval '3 hours'
    else interval '24 hours' end
  order by (m.period=curr) desc, (w.checked_at is null and exists (
    select 1 from private.checkout_priority q where q.unit_id=s.unit_id and q.period=m.period
  )) desc, w.checked_at nulls first,m.period desc limit 1;
  if start_on is null then return null; end if;
  update private.checkout_sources set request_id=token,requested_month=start_on,lease_until=now()+interval '90 seconds' where unit_id=s.unit_id;
  return jsonb_build_object('unit',s.unit_id,'business',s.business,'token',token,'start',start_on,
    'end',least(today,(start_on+interval '1 month')::date-1));
end;
$$;
create or replace function private.get_checkout_review(p_unit_code text, p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare metadata jsonb; ids bigint[];
begin
  select jsonb_agg(jsonb_build_object('code',u.code,'name',u.name,'since',w.since,
    'updated_at',w.current_check,'last_error',coalesce(s.last_error or not s.enabled,true)) order by u.code),array_agg(u.id)
    into metadata,ids
  from private.checkout_units() u left join private.checkout_sources s on s.unit_id=u.id
  left join lateral (
    select min(period) filter (where period=(date_trunc('month',now() at time zone 'America/Sao_Paulo')-idx*interval '1 month')::date) since, max(checked_at) filter(where period=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date) current_check
    from (select period,checked_at,row_number() over(order by period desc)-1 as idx
          from private.checkout_windows where unit_id=u.id) ordered_windows
  ) w on true
  where p_unit_code is null or u.code=p_unit_code;
  if ids is null then raise insufficient_privilege using message='Sem acesso aos checkouts da unidade.'; end if;
  return (with queue as materialized (
    select e.id,e.approved_on from private.checkout_estimates e where e.unit_id=any(ids)
      and e.active and e.amount_cents>e.checkout_cents
  ), page as (
    select id from queue order by approved_on desc,id limit 250 offset greatest(0,p_offset)
  )
  select jsonb_build_object('units',metadata,'total',(select count(*) from queue),'items',coalesce((
    select jsonb_agg(jsonb_build_object('id',e.id,'unit_code',u.code,'unit_name',u.name,'patient_name',e.patient_name,
      'approved_on',e.approved_on,'treatment_id',e.treatment,'amount_cents',e.amount_cents,'checkout_cents',e.checkout_cents,
      'notes',e.notes,'contract',e.contract,'nezva_signed',d.signed,'nezva_at',d.marked_at,'stage',e.stage,'revision',e.revision)
      order by e.approved_on desc,e.id)
    from page join private.checkout_estimates e using(id) join public.units u on u.id=e.unit_id
    left join private.checkout_contracts d on d.unit_id=e.unit_id and d.patient=e.patient
  ),'[]'::jsonb)));
end;
$$;
