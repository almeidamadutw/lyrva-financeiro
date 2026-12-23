-- Keep the legacy context RPC available during rollout. A case must still be
-- in the caller's portfolio and eligible when the follow-up data is requested.
set local lock_timeout = '3s';

create or replace function private.collection_followup(p_case_ids bigint[])
returns table (
  collection_case_id bigint, latest_interaction jsonb,
  last_action_outcome text, last_action_next_at timestamptz,
  has_patient_contact boolean, patient_contact_outcome text, last_collection jsonb
)
language plpgsql stable security definer set search_path = '' set statement_timeout = '5s'
as $$
declare
  v_units bigint[];
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select array_agg(u.id) into v_units from public.units u
  where u.is_active and private.has_unit_access(u.id)
    and exists (select from public.profiles pr where pr.user_id = (select auth.uid()) and pr.is_active
      and pr.role in ('membro','gestora','ceo') and pr.operational_area is distinct from 'support');
  if v_units is null then
    raise exception 'Sem acesso às carteiras de cobrança.' using errcode = '42501';
  end if;
  if p_case_ids is null or cardinality(p_case_ids)>500 or array_ndims(p_case_ids)>1 then
    raise exception 'Consulte até 500 boletos por vez.' using errcode = '22023';
  end if;

  return query
  with requested as materialized (
    select distinct unnest(p_case_ids) as id
  ), patients as materialized (
    select distinct cc.unit_id, cc.patient_unit_id
    from requested r join public.collection_cases cc on cc.id=r.id
    join public.patient_units pu on pu.id=cc.patient_unit_id and pu.unit_id=cc.unit_id
      and pu.is_active and pu.settled_at is null and pu.clinicorp_patient_id is not null
    where cc.unit_id=any(v_units)
  ), eligible as materialized (
    -- Consider eligible siblings even across batches. Only the stage is shared.
    select cc.id, cc.unit_id, cc.patient_unit_id, cc.status, cc.updated_at,
      action.id as action_id, action.outcome, action.occurred_at, action.next_action_at
    from patients p join public.collection_cases cc using(unit_id,patient_unit_id)
    join public.installments i on i.id=cc.installment_id and i.unit_id=cc.unit_id
      and i.source='clinicorp' and i.clinicorp_source_state='open'
      and i.status not in ('paid','cancelled','refunded')
      and i.due_date<v_today and i.expected_amount>i.paid_amount
    join public.payment_plans pp on pp.id=i.payment_plan_id and pp.unit_id=i.unit_id
      and pp.patient_unit_id=cc.patient_unit_id and pp.source='clinicorp'
      and pp.status='active' and pp.archived_at is null
      and (pp.payment_method='boleto' or private.clinicorp_verified_open_boleto_installment(i.id))
    left join lateral (
      -- A later annotation must not erase a promise or a reported payment.
      select ci.id, ci.outcome, ci.occurred_at, ci.next_action_at
      from public.collection_interactions ci
      where ci.collection_case_id=cc.id and ci.unit_id=cc.unit_id and ci.outcome<>'note'
      order by ci.occurred_at desc,ci.id desc limit 1
    ) action on true
    where cc.status not in ('paid','closed') and cc.eligible_at<=v_today
  ), patient_contact as (
    select distinct on (e.unit_id,e.patient_unit_id)
      e.unit_id,e.patient_unit_id,e.status,e.outcome
    from eligible e where e.action_id is not null or e.status<>'pending_contact'
    order by e.unit_id,e.patient_unit_id,e.occurred_at desc nulls last,
      e.action_id desc nulls last,e.updated_at desc,e.id desc
  )
  select e.id, to_jsonb(latest), e.outcome, e.next_action_at,
    pc.patient_unit_id is not null, case when pc.status<>'protested' then pc.outcome end,
    to_jsonb(attempt)
  from requested r join eligible e on e.id=r.id
  left join patient_contact pc on pc.unit_id=e.unit_id and pc.patient_unit_id=e.patient_unit_id
  left join lateral (
    select ci.id,ci.collection_case_id,ci.performed_by,ci.channel,ci.outcome,
      ci.notes,ci.occurred_at,ci.next_action_at
    from public.collection_interactions ci
    where ci.collection_case_id=e.id and ci.unit_id=e.unit_id
    order by ci.occurred_at desc,ci.id desc limit 1
  ) latest on true
  left join lateral (
    -- No notes, transcripts or automatically generated agreement/protest events.
    select ci.id,ci.collection_case_id,ci.performed_by,ci.channel,ci.outcome,ci.occurred_at
    from public.collection_interactions ci
    where ci.collection_case_id=e.id and ci.unit_id=e.unit_id and ci.performed_by is not null
      and ci.channel in ('call','whatsapp','email','in_person')
      and ci.outcome in ('contact','no_contact','negotiation','promise','payment_reported','payment')
    order by ci.occurred_at desc,ci.id desc limit 1
  ) attempt on true
  order by e.id;
end;
$$;

create or replace function public.get_collection_followup(p_case_ids bigint[])
returns table (
  collection_case_id bigint, latest_interaction jsonb,
  last_action_outcome text, last_action_next_at timestamptz,
  has_patient_contact boolean, patient_contact_outcome text, last_collection jsonb
)
language sql stable security invoker set search_path = ''
as $$
  select * from private.collection_followup(p_case_ids)
$$;

revoke all on function private.collection_followup(bigint[]),public.get_collection_followup(bigint[])
  from public,anon,authenticated,service_role;
grant execute on function private.collection_followup(bigint[]),public.get_collection_followup(bigint[])
  to authenticated;
