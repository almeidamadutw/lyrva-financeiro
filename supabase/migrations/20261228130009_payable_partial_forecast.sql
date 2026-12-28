-- An explicit null from Clinicorp is an unknown amount, including in the consolidated projection.
create or replace function public.finish_payable_reports(p_token uuid,p_data jsonb,p_retry integer)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare
  f private.ap_feeds; ts timestamptz:=clock_timestamp();
  flow jsonb:=p_data->'flow'; v_purchases jsonb:=p_data->'purchases'; costs jsonb:=p_data->'costs';
begin
  select * into f from private.ap_feeds where token=p_token and lease>=ts for update;
  if not found then return false; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or p_data-array['purchases','flow','costs','requested']<>'{}'::jsonb
    then raise exception 'Resposta inválida.'; end if;
  if flow is not null and (flow-array['today','in7','out7','in30','out30']<>'{}'::jsonb
    or not flow?&array['today','in7','out7','in30','out30']
    or flow->>'today' is distinct from (ts at time zone 'America/Sao_Paulo')::date::text
    or exists(select from jsonb_each(flow-'today') j where j.value::text !~ '^(null|\d{1,15})$')
    or not exists(select from jsonb_each(flow-'today') j where j.value<>'null'::jsonb)
    or (flow->>'out30')::bigint<(flow->>'out7')::bigint or (flow->>'in30')::bigint<(flow->>'in7')::bigint)
    then raise exception 'Previsão inválida.'; end if;
  if v_purchases is not null and (jsonb_typeof(v_purchases)<>'array' or jsonb_array_length(v_purchases)>10000
    or (select count(distinct e->>'id') from jsonb_array_elements(v_purchases) e)<>jsonb_array_length(v_purchases)
    or exists(select from jsonb_array_elements(v_purchases) e where
      not e?&array['id','date','code','reference','status'] or e-array['id','date','code','reference','status']<>'{}'::jsonb
      or (e->>'id')::uuid::text is distinct from e->>'id' or coalesce(e->>'status','') not in ('comprado','recebido')
      or coalesce(e->>'code','') !~ '^[a-zA-Z0-9._/-]{1,100}$'
      or jsonb_typeof(e->'code')<>'string' or jsonb_typeof(e->'reference') not in ('string','null')
      or e->>'reference' !~ '^[a-zA-Z0-9._/-]{1,100}$' or coalesce(e->>'date','')!~ '^\d{4}-\d{2}-\d{2}$'
      or (e->>'date')::date>(ts at time zone 'America/Sao_Paulo')::date))
    then raise exception 'Compras inválidas.'; end if;
  if costs is not null then
    if f.cost_period is null or jsonb_array_length(costs)>10000 or exists(
      select from jsonb_array_elements(costs) e where
        not e?&array['day','category','kind','cents','count'] or e-array['day','category','kind','cents','count']<>'{}'::jsonb
        or (e->>'day')::date not between f.cost_period and f.cost_cutoff or e->>'day' is null
        or coalesce(e->>'kind','') not in ('fixed','variable','unknown') or e->'cents' is null
        or (e->'cents')::text !~ '^[1-9]\d{0,14}$' or (e->'count')::text !~ '^[1-9]\d{0,6}$'
        or jsonb_typeof(e->'category')<>'string' or length(e->>'category') not between 1 and 120)
    then raise exception 'Detalhes inválidos.'; end if;
    -- Align every day and category with the previously reconciled cash book.
    if not exists(select from private.clinicorp_month_books b where b.unit_id=f.unit_id
      and b.period=f.cost_period and b.through_day=f.cost_cutoff and b.last_error is null and b.payload is not null
      and not exists(
        select 1 from (
          select e->>'day' d,e->>'category' c,(e->>'cents')::bigint n from jsonb_array_elements(costs) e
          union all
          select e->>'day',e->>'category',-(e->>'cents')::bigint from jsonb_array_elements(b.payload->'expenses') e
        ) t group by d,c having sum(n)<>0
      )) then costs:=null;
    else
      insert into private.ap_costs values(f.unit_id,f.cost_period,f.cost_cutoff,costs,ts)
        on conflict(unit_id,period) do update set items=excluded.items,captured=excluded.captured,through_day=excluded.through_day;
    end if;
  end if;
  update private.ap_feeds set token=null,lease=null,next_try=ts+make_interval(secs=>greatest(600,least(604800,coalesce(p_retry,1800)))),
    purchases=coalesce(v_purchases,f.purchases),purchases_at=case when v_purchases is null then f.purchases_at else ts end,
    purchases_error=v_purchases is null,forecast=coalesce(flow,f.forecast),
    forecast_at=case when flow is null then f.forecast_at else ts end,
    forecast_error=case when p_data->>'requested'='true' then flow is null else f.forecast_error end,
    cost_error=case when f.cost_period is null then f.cost_error else costs is null end
    where unit_id=f.unit_id;
  return true;
end;
$$;
revoke all on function public.claim_payable_reports(text),public.finish_payable_reports(uuid,jsonb,integer) from public,anon,authenticated,service_role;
grant execute on function public.claim_payable_reports(text),public.finish_payable_reports(uuid,jsonb,integer) to service_role;
