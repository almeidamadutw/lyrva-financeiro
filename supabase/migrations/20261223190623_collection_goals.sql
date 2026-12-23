-- A review is a manual audit event, never a collection contact or a change of stage.
set local lock_timeout = '3s';

create table if not exists private.collection_reviews (
  unit_id bigint not null,
  case_id bigint not null,
  actor_id uuid not null,
  day date not null,
  recorded_at timestamptz not null,
  actor_name text not null check (length(btrim(actor_name)) > 0),
  primary key (unit_id, case_id, day),
  foreign key (case_id, unit_id) references public.collection_cases(id, unit_id),
  check (day = (recorded_at at time zone 'America/Sao_Paulo')::date)
);
alter table private.collection_reviews enable row level security;
revoke all on private.collection_reviews from public, anon, authenticated, service_role;

create or replace function private.collection_review(p_case_id bigint, p_register boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' set lock_timeout = '3s'
as $$
declare
  v_actor uuid := auth.uid();
  v_unit bigint;
  v_name text;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_verified boolean;
begin
  -- Serialize registration with case closure. Reading the history takes no row lock.
  if p_register then
    perform 1 from public.collection_cases cc
    join private.checkout_units() u on u.id = cc.unit_id and u.code in ('sorocaba','salto_de_pirapora')
    where cc.id = p_case_id and cc.status not in ('paid','closed') and cc.eligible_at <= v_today
    for update of cc;
    if not found then
      raise exception 'Análise indisponível para este boleto.' using errcode = '42501';
    end if;
  end if;

  -- Recheck the active portfolio for this patient in this unit after obtaining the lock.
  select cc.unit_id, coalesce(nullif(btrim(pr.full_name),''),'Equipe'),
    private.is_clinicorp_case_verified(cc.id)
  into v_unit, v_name, v_verified
  from public.collection_cases cc
  join private.checkout_units() u on u.id = cc.unit_id and u.code in ('sorocaba','salto_de_pirapora')
  join public.patient_units pu on pu.id = cc.patient_unit_id and pu.unit_id = cc.unit_id
  join public.profiles pr on pr.user_id = v_actor and pr.is_active
  where cc.id = p_case_id and cc.eligible_at <= v_today
    and cc.id = any(private.notice_open_cases(cc.unit_id, pu.patient_id));
  if not found then
    raise exception 'Análise indisponível para este boleto.' using errcode = '42501';
  end if;

  if p_register then
    if v_verified is not true then
      raise exception 'Confira o boleto no Clinicorp antes de registrar a análise.' using errcode = '55000';
    end if;
    insert into private.collection_reviews(unit_id,case_id,actor_id,day,recorded_at,actor_name)
      values (v_unit,p_case_id,v_actor,v_today,now(),v_name)
      on conflict (unit_id,case_id,day) do nothing;
  end if;

  return (
    select jsonb_build_object(
      'history',coalesce(jsonb_agg(jsonb_build_object(
        'day',r.day,'actor',r.actor_name,'at',to_char(r.recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ) order by r.day desc),'[]'::jsonb),
      'canRegister',v_verified is true and count(*) filter (where r.day=v_today)=0
    ) from private.collection_reviews r where r.unit_id=v_unit and r.case_id=p_case_id
  );
end;
$$;

create or replace function public.collection_review(p_case_id bigint, p_register boolean default false)
returns jsonb language sql volatile security invoker set search_path = ''
as $$
  select private.collection_review(p_case_id,p_register)
$$;
revoke all on function private.collection_review(bigint,boolean), public.collection_review(bigint,boolean)
  from public, anon, authenticated, service_role;
grant execute on function private.collection_review(bigint,boolean), public.collection_review(bigint,boolean)
  to authenticated;

-- Current portfolio and monthly recorded attempts, with no patient data in the response.
create or replace function private.collection_goals(p_unit_code text)
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '10s'
as $$
declare
  v_units bigint[];
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_week date := date_trunc('week', v_today::timestamp)::date;
  v_month timestamptz := date_trunc('month', v_today::timestamp) at time zone 'America/Sao_Paulo';
  result jsonb;
begin
  select array_agg(u.id) into v_units
  from private.checkout_units() u
  where u.code in ('sorocaba','salto_de_pirapora')
    and (p_unit_code is null or p_unit_code in ('', 'todas') or u.code = p_unit_code);
  if v_units is null then
    raise exception 'Sem acesso às metas de cobrança desta unidade.' using errcode = '42501';
  end if;

  -- Same population as collection_portfolio_page before cursor, portfolio or D+3 filters.
  -- Count all overdue titles for the patient before evaluating activity on eligible ones.
  with titles as materialized (
    select cc.id, cc.unit_id, pu.patient_id, i.due_date, (cc.eligible_at <= v_today) is true as eligible
    from public.collection_cases cc
    join public.patient_units pu on pu.id = cc.patient_unit_id and pu.unit_id = cc.unit_id
      and pu.is_active and pu.settled_at is null and pu.clinicorp_patient_id is not null
    join public.installments i on i.id = cc.installment_id and i.unit_id = cc.unit_id
      and i.source = 'clinicorp' and i.clinicorp_source_state = 'open'
      and i.status not in ('paid','cancelled','refunded')
      and i.due_date < v_today and i.expected_amount > i.paid_amount
    join lateral (
      select pp.id from public.payment_plans pp
      where pp.id = i.payment_plan_id and pp.unit_id = i.unit_id and pp.patient_unit_id = pu.id
        and pp.source = 'clinicorp' and pp.status = 'active' and pp.archived_at is null
        and (pp.payment_method = 'boleto' or private.clinicorp_verified_open_boleto_installment(i.id))
      limit 1
    ) plan on true
    where cc.unit_id = any(v_units) and cc.status not in ('paid','closed')
  ), notices as (
    -- An authored notice can cover multiple titles but is not a manual review.
    select distinct e.unit_id, e.patient_id, c.id
    from private.collection_notice_events e cross join lateral unnest(e.case_ids) c(id)
    where e.unit_id = any(v_units) and e.actor_id is not null and e.occurred_at <= now()
  ), reviews as (
    select r.unit_id, r.case_id, max(r.day) as last_day
    from private.collection_reviews r
    where r.unit_id = any(v_units) and r.recorded_at <= now()
    group by r.unit_id, r.case_id
  ), patients as (
    select t.unit_id, t.patient_id, count(*) as overdue, bool_or(t.eligible) as eligible,
      bool_or(t.eligible and (a.occurred_at is not null or n.id is not null or r.last_day is not null)) as followed,
      bool_or(t.eligible and r.last_day >= v_week) as reviewed_week,
      bool_or(t.eligible and t.due_date < v_today - 90) as over_90,
      bool_or(t.eligible and t.due_date < v_today - 90 and r.last_day >= t.due_date + 91) as reviewed_90
    from titles t
    left join notices n on n.id = t.id and n.unit_id = t.unit_id and n.patient_id = t.patient_id
    left join reviews r on r.case_id = t.id and r.unit_id = t.unit_id
    left join lateral (
      select ci.occurred_at from public.collection_interactions ci
      where t.eligible and ci.collection_case_id = t.id and ci.unit_id = t.unit_id
        and ci.performed_by is not null and ci.channel is distinct from 'system'
        and ci.outcome in ('contact','no_contact','negotiation','promise','payment_reported','payment','renegotiated','protest')
        and ci.occurred_at <= now()
      order by ci.occurred_at desc limit 1
    ) a on true
    group by t.unit_id, t.patient_id
  ), portfolio as (
    select unit_id, count(*) filter (where eligible) as eligible,
      count(*) filter (where not eligible) as awaiting,
      count(*) filter (where followed) as followed,
      count(*) filter (where eligible and overdue >= 2) as multiple,
      count(*) filter (where overdue >= 2 and reviewed_week) as reviewed_week,
      count(*) filter (where over_90) as over_90,
      count(*) filter (where reviewed_90) as reviewed_90
    from patients group by unit_id
  ), channels as (
    -- This independent monthly denominator includes authored attempts on now closed cases.
    select ci.unit_id, count(*) as attempts,
      count(*) filter (where (ci.channel in ('call','whatsapp','email','in_person')) is not true) as missing
    from public.collection_interactions ci
    where ci.unit_id = any(v_units) and ci.performed_by is not null
      and ci.outcome in ('contact','no_contact') and ci.occurred_at between v_month and now()
    group by ci.unit_id
  )
  select jsonb_build_object('units', jsonb_agg(jsonb_build_object(
    'code', u.code, 'eligible', coalesce(p.eligible,0), 'awaiting', coalesce(p.awaiting,0),
    'followed', coalesce(p.followed,0), 'multiple', coalesce(p.multiple,0),
    'reviewedWeek', coalesce(p.reviewed_week,0), 'over90', coalesce(p.over_90,0),
    'reviewed90', coalesce(p.reviewed_90,0), 'attempts', coalesce(c.attempts,0),
    'missingChannel', coalesce(c.missing,0)
  ) order by (u.code='sorocaba') desc)) into result
  from public.units u left join portfolio p on p.unit_id=u.id left join channels c on c.unit_id=u.id
  where u.id=any(v_units);
  return result;
end;
$$;

create or replace function public.collection_goals(p_unit_code text default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select private.collection_goals(p_unit_code)
$$;
revoke all on function private.collection_goals(text), public.collection_goals(text)
  from public, anon, authenticated, service_role;
grant execute on function private.collection_goals(text), public.collection_goals(text)
  to authenticated;
