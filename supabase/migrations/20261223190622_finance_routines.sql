set local lock_timeout = '4s';

-- Only changes are persisted. Each unit, date and task has its own version.
-- Keep the profile name at the time of the action, even after a rename.
create table if not exists private.finance_routine_events (
  unit_id bigint not null references public.units(id),
  day date not null,
  key text not null,
  version integer not null check (version > 0),
  done boolean not null,
  actor_id uuid not null,
  actor_name text not null check (btrim(actor_name) <> ''),
  recorded_at timestamptz not null,
  primary key (unit_id,day,key,version),
  check (done = (version % 2 = 1)),
  check (day between date '2026-12-23' and (recorded_at at time zone 'America/Sao_Paulo')::date)
);
alter table private.finance_routine_events enable row level security;
revoke all on private.finance_routine_events from public,anon,authenticated,service_role;

create or replace function private.keep_finance_routine_history()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'O histórico das rotinas não pode ser alterado.' using errcode='42501';
end;
$$;
revoke all on function private.keep_finance_routine_history() from public,anon,authenticated,service_role;
create or replace trigger keep_finance_routine_history
  before update or delete or truncate on private.finance_routine_events
  for each statement execute function private.keep_finance_routine_history();

-- Reads and writes share the same calendar. The first month starts at rollout.
create or replace function private.finance_routine_calendar(p_month date,p_first_business date)
returns table(day date,key text,seq bigint)
language sql immutable strict security invoker set search_path = '' as $$
  with bounds as (
    select (p_month + interval '1 month')::date - 1 as last_day
  ), dates as (
    select p_month + n as d, last_day
    from bounds, generate_series(greatest(0,date '2026-12-23'-p_month),last_day-p_month) n
  )
  select d,t.key,t.seq from dates
  cross join lateral unnest(array_remove(array[
    'payables','receivables','collections','history',
    case when extract(isodow from d)=1 then 'weekly_review' end,
    case when extract(isodow from d)=1 then 'week_ahead' end,
    case when extract(isodow from d)=5 then 'weekly_results' end,
    case when d=p_first_business then 'opening' end,
    case when d=p_first_business then 'monthly_outlook' end,
    case when d=p_first_business then 'report' end,
    case when d=last_day then 'closing' end
  ],null)) with ordinality as t(key,seq)
$$;
revoke all on function private.finance_routine_calendar(date,date) from public,anon,authenticated,service_role;

create or replace function private.finance_routines(p_month date,p_unit_code text,p_change jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'America/Sao_Paulo')::date;
  v_first date;
  v_ids bigint[];
  v_actor uuid := auth.uid();
  v_name text;
  v_day date;
  v_key text;
  v_done boolean;
  v_version integer;
begin
  -- checkout_units checks active profiles, finance areas (including legacy
  -- codes), managers and CEO, excludes support and enforces has_unit_access.
  select array_agg(u.id) into v_ids from private.checkout_units() u
  where u.code in ('sorocaba','salto_de_pirapora') and (p_unit_code is null or u.code=p_unit_code);
  if v_ids is null then
    raise exception 'Sem acesso às rotinas da unidade.' using errcode='42501';
  end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month)<>1
    or p_month<date '2026-12-01' or p_month>v_today then
    raise exception 'Escolha uma competência válida a partir de dezembro de 2026.' using errcode='22023';
  end if;

  -- add_business_days skips weekends. These fixed national holidays can
  -- coincide with the first weekday. Local and movable dates are not included.
  v_first := private.add_business_days(p_month-1,1);
  if to_char(v_first,'MM-DD') in ('01-01','05-01','11-02') then
    v_first := private.add_business_days(v_first,1);
  end if;

  if p_change is not null then
    if p_unit_code is null or jsonb_typeof(p_change)<>'object' then
      raise exception 'Escolha uma unidade e informe a alteração da rotina.' using errcode='22023';
    end if;
    if p_change - array['day','key','done','version'] <> '{}'::jsonb
      or jsonb_typeof(p_change->'done') is distinct from 'boolean'
      or jsonb_typeof(p_change->'version') is distinct from 'number'
      or p_change->>'version' !~ '^(0|[1-9][0-9]{0,8})$' then
      raise exception 'Confira os campos da alteração da rotina.' using errcode='22023';
    end if;
    v_key := p_change->>'key';
    v_done := (p_change->>'done')::boolean;
    select c.day into v_day from private.finance_routine_calendar(p_month,v_first) c
    where to_jsonb(c.day)=p_change->'day' and c.key=v_key and c.day<=v_today;
    if v_day is null then
      raise exception 'Confira a data e a rotina. Só é possível marcar até hoje.' using errcode='22023';
    end if;

    select nullif(btrim(p.full_name),'') into v_name from public.profiles p where p.user_id=v_actor;
    if v_name is null then
      raise exception 'Preencha o nome do perfil para registrar uma rotina.' using errcode='22023';
    end if;
    select coalesce(max(e.version),0) into v_version from private.finance_routine_events e
    where e.unit_id=v_ids[1] and e.day=v_day and e.key=v_key;
    -- Odd versions are completions, even versions reopen the task. The
    -- primary key also rejects a simultaneous write based on the same version.
    insert into private.finance_routine_events(unit_id,day,key,version,done,actor_id,actor_name,recorded_at)
      select v_ids[1],v_day,v_key,v_version+1,v_done,v_actor,v_name,v_now
      where v_version=(p_change->>'version')::integer and v_done=(v_version%2=0)
      on conflict do nothing;
    if not found then
      raise exception 'A rotina já foi atualizada. Recarregue a lista.' using errcode='40001';
    end if;
  end if;

  return (
    with calendar as materialized (
      select * from private.finance_routine_calendar(p_month,v_first)
    ), events as materialized (
      select e.unit_id,e.day,e.key,e.done,e.version,e.recorded_at,e.actor_name
      from private.finance_routine_events e
      where e.unit_id=any(v_ids) and e.day>=p_month and e.day<(p_month+interval '1 month')::date
    ), latest as (
      select distinct on (unit_id,day,key) * from events order by unit_id,day,key,version desc
    )
    select jsonb_build_object('today',v_today,'month',p_month,'units',jsonb_agg(jsonb_build_object(
      'id',u.id,'code',u.code,'name',u.name,'firstBusiness',v_first,
      'items',(
        select jsonb_agg(jsonb_build_object('day',c.day,'key',c.key,'done',coalesce(l.done,false),
          'version',coalesce(l.version,0),'at',l.recorded_at,'actor',l.actor_name) order by c.day,c.seq)
        from calendar c left join latest l on l.unit_id=u.id and l.day=c.day and l.key=c.key
      ),
      'history',coalesce((
        select jsonb_agg(jsonb_build_object('day',e.day,'key',e.key,'done',e.done,'version',e.version,
          'at',e.recorded_at,'actor',e.actor_name) order by e.recorded_at desc,e.version desc,e.day,e.key)
        from events e where e.unit_id=u.id
      ),'[]'::jsonb)
    ) order by u.id))
    from public.units u where u.id=any(v_ids)
  );
end;
$$;

create or replace function public.finance_routines(
  p_month date,p_unit_code text default null,p_change jsonb default null
) returns jsonb language sql volatile security invoker set search_path = '' as $$
  select private.finance_routines(p_month,p_unit_code,p_change);
$$;
revoke all on function private.finance_routines(date,text,jsonb),public.finance_routines(date,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.finance_routines(date,text,jsonb),public.finance_routines(date,text,jsonb)
  to authenticated;
notify pgrst, 'reload schema';
