-- Reuse the authorized approval window. Never expose item-level production to the UI.
set local lock_timeout='3s';

create table if not exists private.clinicorp_production (
  estimate_id uuid primary key references private.checkout_estimates(id) on delete cascade,
  items jsonb check (jsonb_typeof(items)='array'),
  checked_at timestamptz not null
);
alter table private.clinicorp_production enable row level security;
revoke all on private.clinicorp_production from public,anon,authenticated,service_role;

-- Empty array = checked, no executions. SQL null = incomplete or inconsistent source.
-- Rebuild only the three whitelisted fields. A bad item must never break checkout.
create or replace function private.production_items(p_items jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  item jsonb;
  result jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then return null; end if;
  if jsonb_array_length(p_items)>5000 then return null; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if coalesce(item->>'id','') !~ '^[1-9][0-9]{0,31}$'
       or coalesce(item->>'day','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or jsonb_typeof(item->'cents') is distinct from 'number'
       or (item->>'cents') !~ '^[0-9]{1,12}$'
       or (item->>'day')::date > (now() at time zone 'America/Sao_Paulo')::date then
      return null;
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','day',x->>'day','cents',x->'cents')),'[]'::jsonb)
    into result from jsonb_array_elements(p_items) x;
  return result;
exception when data_exception then return null;
end;
$$;
revoke all on function private.production_items(jsonb) from public,anon,authenticated,service_role;

create or replace function private.apply_production_window(p_token uuid,p_start date,p_rows jsonb,p_retry integer)
returns integer language plpgsql security definer set search_path='' as $$
declare
  unit bigint;
  received integer;
begin
  select unit_id into unit from private.checkout_sources
    where request_id=p_token and requested_month=p_start and lease_until>now() and enabled for update;
  if not found then raise invalid_parameter_value using message='Janela de consulta vencida.'; end if;
  -- The existing implementation validates token, business and date, applies revisions and
  -- deactivates superseded plans. Both snapshots commit in the same transaction.
  received:=private.apply_checkout_window(p_token,p_start,p_rows,p_retry);
  if received>0 then
    insert into private.clinicorp_production(estimate_id,items,checked_at)
    select e.id,private.production_items(x.production),now()
      from jsonb_to_recordset(p_rows) x(patient text,treatment text,plan text,production jsonb)
      join private.checkout_estimates e on e.unit_id=unit and e.patient=x.patient
        and e.treatment=x.treatment and e.plan=x.plan and e.active and e.unlinked_header is null
    on conflict(estimate_id) do update set items=excluded.items,checked_at=excluded.checked_at;
  end if;
  return received;
end;
$$;
create or replace function public.apply_checkout_window(p_token uuid,p_start date,p_rows jsonb,p_retry integer)
returns integer language sql security invoker set search_path='' as $$
  select private.apply_production_window(p_token,p_start,p_rows,p_retry)
$$;
revoke all on function public.apply_checkout_window(uuid,date,jsonb,integer),
  private.apply_production_window(uuid,date,jsonb,integer) from public,anon,authenticated,service_role;
grant execute on function public.apply_checkout_window(uuid,date,jsonb,integer),
  private.apply_production_window(uuid,date,jsonb,integer) to service_role;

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
  order by (m.period=curr) desc, (w.checked_at is null and exists (
    select 1 from private.checkout_priority q where q.unit_id=s.unit_id and q.period=m.period
  )) desc, (p.period is not null) desc, case when p.period is not null then p.period end desc, w.checked_at nulls first,m.period desc limit 1;
  if start_on is null then return null; end if;
  update private.checkout_sources set request_id=token,requested_month=start_on,lease_until=now()+interval '90 seconds' where unit_id=s.unit_id;
  return jsonb_build_object('unit',s.unit_id,'business',s.business,'token',token,'start',start_on,
    'end',least(today,(start_on+interval '1 month')::date-1));
end;
$$;
