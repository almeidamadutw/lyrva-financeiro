-- Read-only. The open queue cannot tell us who has left it. Start from the
-- interaction history and verify receipts against the current Clinicorp mirror.
create or replace function private.collection_payment_returns(p_unit_code text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
set statement_timeout = '10s'
as $$
declare
  v_units bigint[];
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_result jsonb;
begin
  if not exists (
    select 1 from public.profiles p where p.user_id = (select auth.uid())
      and p.is_active and p.role <> 'suporte' and p.operational_area is distinct from 'support'
  ) then
    raise exception using errcode = '42501', message = 'Sem acesso aos relatórios de cobrança.';
  end if;

  select array_agg(u.id) into v_units from public.units u
  where u.is_active and private.has_unit_access(u.id)
    and (p_unit_code is null or u.code = p_unit_code);
  if v_units is null then
    raise exception using errcode = '42501', message = 'Sem acesso à unidade solicitada.';
  end if;

  with events as materialized (
    select c.unit_id, c.patient_unit_id, pu.patient_id, pu.clinicorp_patient_id,
      c.installment_id, (e.occurred_at at time zone 'America/Sao_Paulo')::date as event_day,
      e.outcome = 'renegotiated' as formal,
      nullif(btrim(s.raw->>'PaymentHeaderId'), '') as header_id,
      nullif(btrim(s.raw->>'TreatmentId'), '') as treatment_id
    from public.collection_interactions e
    join public.collection_cases c on c.id = e.collection_case_id and c.unit_id = e.unit_id
    join public.patient_units pu on pu.id = c.patient_unit_id and pu.unit_id = c.unit_id
    join public.installments i on i.id = c.installment_id and i.unit_id = c.unit_id
    join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
      and pp.patient_unit_id = pu.id
    left join public.clinicorp_payment_snapshot s on s.unit_id = i.unit_id
      and s.clinicorp_payment_id = i.clinicorp_installment_id
      and s.clinicorp_patient_id = pu.clinicorp_patient_id
    where c.unit_id = any(v_units) and c.status in ('closed','paid')
      and c.closed_at is not null and pu.clinicorp_patient_id is not null
      and i.source = 'clinicorp' and pp.source = 'clinicorp'
      and i.due_date < (e.occurred_at at time zone 'America/Sao_Paulo')::date
      and (e.outcome = 'renegotiated' or e.notes ilike '%renegoci%')
  ),
  -- One cohort per patient/unit. A free-text mention never supersedes a
  -- completed agreement and never qualifies for the confirmed report.
  latest as materialized (
    select distinct on (unit_id, patient_unit_id)
      unit_id, patient_unit_id, patient_id, clinicorp_patient_id, formal, event_day
    from events
    order by unit_id, patient_unit_id, formal desc, event_day desc
  ),
  outside_queue as materialized (
    select l.* from latest l
    where not exists (
      -- Same eligibility as get_collection_queue_filtered, without UI filters.
      select 1 from public.patient_units pu
      join public.collection_cases c on c.patient_unit_id = pu.id and c.unit_id = pu.unit_id
      join public.installments i on i.id = c.installment_id and i.unit_id = c.unit_id
      join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
      where pu.unit_id = l.unit_id and pu.patient_id = l.patient_id
        and pu.is_active and pu.settled_at is null and pu.clinicorp_patient_id is not null
        and c.status not in ('paid','closed') and c.eligible_at <= v_today
        and i.source = 'clinicorp' and i.clinicorp_source_state = 'open'
        and i.status not in ('paid','cancelled','refunded') and i.expected_amount > i.paid_amount
        and pp.source = 'clinicorp' and pp.archived_at is null and pp.status = 'active'
        and (pp.payment_method = 'boleto' or private.clinicorp_verified_open_boleto_installment(i.id))
    )
  ),
  receipts as materialized (
    -- Require the exact paid title, not a payment promise, import timestamp
    -- or the outstanding balance captured at renegotiation.
    select q.unit_id, q.patient_unit_id, q.formal, q.event_day, i.id, i.paid_amount,
      coalesce(private.fiscal_clinicorp_day(s.raw->>'ReceivedDate'),
               private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate')) as paid_day,
      exists (
        select 1 from events e
        where e.unit_id = q.unit_id and e.patient_unit_id = q.patient_unit_id
          and e.formal = q.formal and e.event_day = q.event_day
          and (e.installment_id = i.id
            or (e.header_id not in ('0','null','undefined','-') and e.header_id = btrim(s.raw->>'PaymentHeaderId'))
            or (e.treatment_id not in ('0','null','undefined','-') and e.treatment_id = btrim(s.raw->>'TreatmentId')))
      ) as linked
    from outside_queue q
    join public.payment_plans pp on pp.unit_id = q.unit_id and pp.patient_unit_id = q.patient_unit_id
    join public.installments i on i.unit_id = pp.unit_id and i.payment_plan_id = pp.id
    join public.clinicorp_payment_snapshot s on s.unit_id = i.unit_id
      and s.clinicorp_payment_id = i.clinicorp_installment_id and s.clinicorp_patient_id = q.clinicorp_patient_id
    where pp.source = 'clinicorp' and i.source = 'clinicorp'
      and i.status = 'paid' and i.clinicorp_source_state = 'paid'
      and i.confirmed_at is not null and i.paid_amount > 0
      and s.source_presence = 'present' and s.payment_confirmed and not s.cancelled
      and s.source_presence_checked_at >= (select seeded_at from private.clinicorp_sync_control where singleton)
      and s.due_date = i.due_date and s.amount = i.expected_amount
      and coalesce(upper(btrim(s.raw->>'ExternalStatus')), '') in ('', 'PAID')
      and not exists (
        select 1 from public.payments p where p.unit_id = i.unit_id and p.installment_id = i.id
          and p.source = 'clinicorp' and (p.reversed_at is not null or p.status in ('reversed','refunded','chargeback'))
      )
  ),
  first_day as (
    -- Prefer the first linked day. A payment on a different contract is
    -- review-only, even if that patient has a formal agreement.
    select distinct on (unit_id, patient_unit_id)
      unit_id, patient_unit_id, event_day, formal, linked, paid_day, sum(paid_amount) as amount
    from receipts
    where paid_day between event_day and v_today and (formal or linked)
    group by unit_id, patient_unit_id, event_day, formal, linked, paid_day
    order by unit_id, patient_unit_id, linked desc, paid_day
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'patient', p.full_name, 'unit', u.name, 'eventDay', f.event_day,
    'paidDay', f.paid_day, 'amount', f.amount,
    'status', case when not f.formal then 'note' when not f.linked then 'unlinked' else 'confirmed' end
  ) order by p.full_name, u.name, f.patient_unit_id), '[]'::jsonb)
  into v_result
  from first_day f
  join outside_queue q on q.patient_unit_id = f.patient_unit_id and q.unit_id = f.unit_id
  join public.patients p on p.id = q.patient_id
  join public.units u on u.id = f.unit_id;
  return v_result;
end;
$$;

revoke all on function private.collection_payment_returns(text) from public, anon, authenticated;
grant execute on function private.collection_payment_returns(text) to authenticated;

create or replace function public.get_collection_payment_returns(p_unit_code text default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.collection_payment_returns(p_unit_code); $$;

revoke all on function public.get_collection_payment_returns(text) from public, anon, authenticated;
grant execute on function public.get_collection_payment_returns(text) to authenticated;
