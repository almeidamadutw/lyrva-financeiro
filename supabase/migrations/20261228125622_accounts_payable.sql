-- Read models only. No writes to cash, the monthly books, the DRE or suppliers.
set local lock_timeout='4s';
create table if not exists private.ap_feeds (
  unit_id bigint primary key references public.units(id),
  token uuid unique, lease timestamptz, next_try timestamptz,
  forecast jsonb, forecast_at timestamptz, forecast_error boolean not null default false,
  purchases jsonb, purchases_at timestamptz, purchases_error boolean not null default false,
  cost_error boolean not null default false, cost_period date, cost_cutoff date,
  check ((token is null)=(lease is null))
);
create table if not exists private.ap_costs (
  unit_id bigint references public.units(id), period date, through_day date not null,
  items jsonb not null, captured timestamptz not null, primary key(unit_id,period)
);
create table if not exists private.ap_positions (
  unit_id bigint references public.units(id), revision integer check(revision>0),
  recorded_at timestamptz not null default now(), actor uuid not null, actor_name text not null,
  items jsonb not null, primary key(unit_id,revision)
);
create table if not exists private.ap_checks (
  unit_id bigint references public.units(id), purchase uuid, revision integer check(revision>0),
  recorded_at timestamptz not null default now(), actor uuid not null, actor_name text not null,
  ref text, primary key(unit_id,purchase,revision)
);
alter table private.ap_feeds enable row level security;
alter table private.ap_costs enable row level security;
alter table private.ap_positions enable row level security;
alter table private.ap_checks enable row level security;
revoke all on private.ap_feeds,private.ap_costs,private.ap_positions,private.ap_checks from public,anon,authenticated,service_role;

create or replace function public.claim_payable_reports(p_code text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
  src record; f private.ap_feeds; b private.clinicorp_month_books;
  ts timestamptz:=clock_timestamp(); today date:=(ts at time zone 'America/Sao_Paulo')::date;
  job uuid:=gen_random_uuid(); can_call boolean; want_flow boolean;
begin
  select s.unit_id,s.business into src from private.checkout_sources s join public.units u on u.id=s.unit_id
    where u.code=p_code and u.code in ('sorocaba','salto_de_pirapora') and u.is_active and s.enabled;
  if not found then return null; end if;
  insert into private.ap_feeds(unit_id) values(src.unit_id) on conflict do nothing;
  select * into f from private.ap_feeds where unit_id=src.unit_id for update skip locked;
  if not found or f.lease>ts or f.next_try>ts then return null; end if;
  can_call:=exists(select from private.clinicorp_sync_control where singleton and enabled)
    and not exists(select from private.clinicorp_sync_unit_limits l where l.unit_id=src.unit_id
      and (l.reminder_source_reserved_until>ts or (l.consecutive_failures>0 and l.next_source_at>ts)))
    and not exists(select from private.clinicorp_month_books m where m.unit_id=src.unit_id and (m.lease_until>ts or m.pause_until>ts));
  want_flow:=can_call and (f.forecast_at is null or f.forecast_error or f.forecast_at<ts-interval '3 hours'
    or (f.forecast->>'today')::date<>today);
  if can_call then
    select m.* into b from private.clinicorp_month_books m
    left join private.ap_costs a on a.unit_id=m.unit_id and a.period=m.period
    where m.unit_id=src.unit_id and m.payload is not null and m.last_error is null
      and (a.captured is null or m.through_day>a.through_day or
        (m.checked_at>a.captured and a.captured<ts-interval '3 hours'))
    order by (m.period=date_trunc('month',today)::date) desc,a.captured nulls first,m.period desc limit 1;
  end if;
  update private.ap_feeds set token=job,lease=ts+interval '110 seconds',
    cost_period=b.period,cost_cutoff=b.through_day where unit_id=src.unit_id;
  return jsonb_build_object('token',job,'unit',src.unit_id,'business',src.business,'today',today,
    'flow',want_flow,'period',b.period,'cutoff',b.through_day);
end;
$$;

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
    or exists(select from jsonb_each(flow-'today') j where j.value::text !~ '^\d{1,15}$')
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

create or replace function private.validate_ap_position(items jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 1000 then return false; end if;
  return (select count(distinct lower(btrim(e->>'id')))=jsonb_array_length(items) from jsonb_array_elements(items) e)
    and not exists(select from jsonb_array_elements(items) e where jsonb_typeof(e)<>'object'
      or not e?&array['id','supplier','category','due','kind','cents','interestCents','penaltyCents']
      or e-array['id','supplier','category','due','kind','cents','interestCents','penaltyCents']<>'{}'::jsonb
      or exists(select from jsonb_each(e) j where j.key in ('id','supplier','category','due','kind')
        and (jsonb_typeof(j.value)<>'string' or length(e->>j.key)>120 or length(btrim(e->>j.key)) not between 1 and 120 or e->>j.key~'[[:cntrl:]]'))
      or length(e->>'id')>100 or e->>'kind' not in ('fixed','variable','unknown')
      or e->>'due'!~'^\d{4}-\d{2}-\d{2}$' or (e->>'due')::date not between '1990-01-01' and '2100-12-31'
      or (e->'cents')::text !~ '^[1-9]\d{0,10}$' or (e->'interestCents')::text !~ '^(null|\d{1,11})$'
      or (e->'penaltyCents')::text !~ '^(null|\d{1,11})$')
    ;
exception when others then return false;
end;
$$;
revoke all on function private.validate_ap_position(jsonb) from public,anon,authenticated,service_role;

create or replace function private.accounts_payable(p_month date,p_unit_code text,p_change jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); actor_label text; today date:=(now() at time zone 'America/Sao_Paulo')::date;
  ids bigint[]; rev integer; order_id uuid; ref_code text; is_manager boolean;
begin
  select array_agg(u.id) into ids from private.checkout_units() u
    where u.code in ('sorocaba','salto_de_pirapora') and (p_unit_code is null or p_unit_code=u.code);
  if ids is null then raise exception 'Sem acesso à unidade.' using errcode='42501'; end if;
  if p_month is null or not isfinite(p_month) or p_month<'2026-01-01' or p_month>today or extract(day from p_month)<>1
    then raise exception 'Mês inválido.' using errcode='22023'; end if;
  select role in ('gestora','ceo'),coalesce(nullif(btrim(p.full_name),''),'Equipe')
    into is_manager,actor_label from public.profiles p where p.user_id=who and p.is_active;
  if p_change is not null then
    if p_unit_code is null or cardinality(ids)<>1 or jsonb_typeof(p_change)<>'object'
      or coalesce((p_change->'revision')::text,'')!~'^\d{1,9}$'
      then raise exception 'Confira a unidade e a versão.' using errcode='22023'; end if;
    perform pg_advisory_xact_lock(hashtextextended('payables:'||ids[1],0));
    if p_change->>'action'='position' then
      if p_change-array['action','revision','items']<>'{}'::jsonb or not private.validate_ap_position(p_change->'items')
        then raise exception 'Posição inválida.' using errcode='22023'; end if;
      select coalesce(max(revision),0) into rev from private.ap_positions where unit_id=ids[1];
      if rev<>(p_change->>'revision')::integer then raise exception 'Posição alterada.' using errcode='40001'; end if;
      if not exists(select from private.ap_positions where unit_id=ids[1] and revision=rev and items=p_change->'items'
        and (recorded_at at time zone 'America/Sao_Paulo')::date=today) then
        insert into private.ap_positions(unit_id,revision,actor,actor_name,items)
        values(ids[1],rev+1,who,actor_label,p_change->'items');
      end if;
    elsif p_change->>'action'='check' then
      order_id:=(p_change->>'id')::uuid;
      ref_code:=btrim(p_change->>'ref');
      if p_change-array['action','id','revision','ref']<>'{}'::jsonb or not p_change?'ref'
        or (ref_code is not null and (jsonb_typeof(p_change->'ref')<>'string' or ref_code!~'^[a-zA-Z0-9._/-]{1,100}$'))
        or not exists(select from private.ap_feeds f cross join lateral jsonb_array_elements(f.purchases) elem
          where unit_id=ids[1] and elem->>'id'=order_id::text and not f.purchases_error and f.purchases_at>now()-interval '24 hours')
        then raise exception 'Pedido ou referência inválida.' using errcode='22023'; end if;
      select coalesce(max(revision),0) into rev from private.ap_checks where unit_id=ids[1] and purchase=order_id;
      if rev<>(p_change->>'revision')::integer then raise exception 'Conferência alterada.' using errcode='40001'; end if;
      if (rev%2=0)=(ref_code is null) then raise exception 'Etapa inválida.' using errcode='22023'; end if;
      insert into private.ap_checks(unit_id,purchase,revision,actor,actor_name,ref) values(ids[1],order_id,rev+1,who,actor_label,ref_code);
    else raise exception 'Operação inválida.' using errcode='22023'; end if;
  end if;

  return (select jsonb_build_object('today',today,'month',p_month,'units',jsonb_agg(jsonb_build_object(
    'code',u.code,'name',u.name,'forecast',f.forecast,'forecastAt',f.forecast_at,'forecastError',coalesce(f.forecast_error,false),
    'purchasesAt',f.purchases_at,'purchasesError',coalesce(f.purchases_error,false),
    'purchases',coalesce((select jsonb_agg(e||jsonb_build_object('ref',l.ref,'actor',l.actor_name,'revision',coalesce(l.revision,0),'at',l.recorded_at) order by e->>'date' desc,e->>'code')
      from jsonb_array_elements(f.purchases) e left join lateral (
        select * from private.ap_checks c where c.unit_id=u.id and c.purchase=(e->>'id')::uuid order by c.revision desc limit 1
      ) l on true),'[]'::jsonb),
    'position',case when pos.revision is not null then jsonb_build_object('revision',pos.revision,'actor',pos.actor_name,'at',pos.recorded_at,'items',pos.items) end,
    'imports',coalesce((select jsonb_agg(jsonb_build_object('revision',i.revision,'actor',i.actor_name,'at',i.recorded_at,'count',jsonb_array_length(i.items)) order by i.revision desc)
      from (select * from private.ap_positions where unit_id=u.id order by revision desc limit 10)i),'[]'::jsonb),
    'paidAt',b.checked_at,'through',b.through_day,'paidError',b.last_error is not null,
    'paidCents',b.payload->'outCents','paidRows',coalesce(b.payload->'expenses','[]'::jsonb),
    'costs',case when a.through_day=b.through_day and b.last_error is null and not exists(
      select 1 from (
        select e->>'day' d,e->>'category' c,(e->>'cents')::bigint n from jsonb_array_elements(a.items) e
        union all
        select e->>'day',e->>'category',-(e->>'cents')::bigint from jsonb_array_elements(b.payload->'expenses') e
      ) t group by d,c having sum(n)<>0
    ) then a.items end,
    'cashCents',case when is_manager and b.through_day=today and b.last_error is null and b.payload->'incomeReview' is null
      then basis.opening_cents+(b.payload->>'inCents')::bigint-(b.payload->>'outCents')::bigint end
  ) order by u.code desc)) from public.units u left join private.ap_feeds f on f.unit_id=u.id
    left join private.clinicorp_month_books b on b.unit_id=u.id and b.period=p_month
    left join private.ap_costs a on a.unit_id=u.id and a.period=p_month
    left join lateral (select * from private.month_basis where unit_id=u.id and period=p_month order by revision desc limit 1) basis on true
    left join lateral (select * from private.ap_positions where unit_id=u.id order by revision desc limit 1) pos on true
    where u.id=any(ids));
end;
$$;
create or replace function public.accounts_payable(p_month date,p_unit_code text default null,p_change jsonb default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select private.accounts_payable(p_month,p_unit_code,p_change);
$$;
revoke all on function private.accounts_payable(date,text,jsonb),public.accounts_payable(date,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.accounts_payable(date,text,jsonb),public.accounts_payable(date,text,jsonb) to authenticated;
notify pgrst, 'reload schema';
