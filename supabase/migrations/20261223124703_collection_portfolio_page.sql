-- Count all overdue titles before the page cursor or D+3 can split a patient's debt.
-- The existing queue, contact and agreement procedures remain unchanged.
create or replace function private.collection_portfolio_page(
  p_unit_code text, p_portfolio text, p_after_id bigint, p_limit integer
) returns table (
  id bigint, unit_id bigint, unit_name text, unit_code text, patient_id bigint, patient_name text,
  phone text, installment_id bigint, installment_number integer, due_date date, open_amount numeric,
  eligible_at date, status text, responsible_user_id uuid, responsible_name text, next_action_at timestamptz,
  protested_at timestamptz, notes text, installment_status text, updated_at timestamptz,
  source_verified_at timestamptz, overdue_count bigint, is_eligible boolean
)
language plpgsql stable security definer set search_path = '' set statement_timeout = '10s'
as $$
declare
  v_units bigint[];
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if not exists (
    select 1 from public.profiles pr
    where pr.user_id = (select auth.uid()) and pr.is_active
      and pr.role in ('membro', 'gestora', 'ceo') and pr.operational_area is distinct from 'support'
  ) then
    raise exception 'Sem acesso às carteiras de cobrança.' using errcode = '42501';
  end if;
  select array_agg(u.id) into v_units
  from public.units u
  where u.is_active and private.has_unit_access(u.id)
    and (p_unit_code is null or p_unit_code in ('', 'todas') or p_unit_code = u.code);
  if v_units is null then
    raise exception 'Sem acesso à unidade solicitada.' using errcode = '42501';
  end if;
  if p_portfolio is null or p_portfolio not in ('one', 'multiple') then
    raise exception 'Carteira de cobrança inválida.' using errcode = '22023';
  end if;

  return query
  -- collection_cases.installment_id is unique. Keep only keys in the window,
  -- and fetch contact details and source confirmation for the current page.
  with counted as (
    select cc.id, pu.patient_id, pu.clinicorp_patient_id,
      count(*) over (partition by cc.unit_id, pu.patient_id) as overdue_count
    from public.collection_cases cc
    join public.patient_units pu on pu.id = cc.patient_unit_id and pu.unit_id = cc.unit_id
      and pu.is_active and pu.settled_at is null and pu.clinicorp_patient_id is not null
    join public.installments i on i.id = cc.installment_id and i.unit_id = cc.unit_id
      and i.source = 'clinicorp' and i.clinicorp_source_state = 'open'
      and i.status not in ('paid', 'cancelled', 'refunded')
      and i.due_date < v_today and i.expected_amount > i.paid_amount
    join lateral (
      select pp.id from public.payment_plans pp
      where pp.id = i.payment_plan_id and pp.unit_id = i.unit_id and pp.patient_unit_id = pu.id
        and pp.source = 'clinicorp' and pp.status = 'active' and pp.archived_at is null
        and (pp.payment_method = 'boleto' or private.clinicorp_verified_open_boleto_installment(i.id))
      limit 1
    ) plan on true
    where cc.unit_id = any(v_units) and cc.status not in ('paid', 'closed')
  ), page as materialized (
    select c.* from counted c
    where c.id > coalesce(p_after_id, 0)
      and ((p_portfolio = 'one' and c.overdue_count = 1)
        or (p_portfolio = 'multiple' and c.overdue_count >= 2))
    order by c.id
    limit least(300, greatest(1, coalesce(p_limit, 300)))
  )
  select cc.id, cc.unit_id, u.name, u.code, q.patient_id, p.full_name,
    case when cc.eligible_at <= v_today then p.phone end,
    i.id, i.installment_number, i.due_date, i.expected_amount - i.paid_amount,
    cc.eligible_at, cc.status, cc.responsible_user_id, coalesce(pr.full_name, 'Sem responsável'),
    cc.next_action_at, cc.protested_at, case when cc.eligible_at <= v_today then cc.notes end,
    i.status, cc.updated_at,
    case when s.source_presence = 'present'
      and s.source_presence_checked_at >= (select sc.seeded_at from private.clinicorp_sync_control sc where sc.singleton)
      and s.amount = i.expected_amount and i.paid_amount = 0 and s.due_date = i.due_date
      and s.clinicorp_patient_id = q.clinicorp_patient_id
      and not s.payment_received and not s.payment_confirmed and not s.cancelled
      then s.source_presence_checked_at end,
    q.overdue_count, cc.eligible_at <= v_today
  from page q
  join public.collection_cases cc on cc.id = q.id
  join public.units u on u.id = cc.unit_id
  join public.patients p on p.id = q.patient_id
  join public.installments i on i.id = cc.installment_id and i.unit_id = cc.unit_id
  left join public.clinicorp_payment_snapshot s
    on s.unit_id = cc.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
  left join public.profiles pr on pr.user_id = cc.responsible_user_id
  order by cc.id;
end;
$$;

create or replace function public.get_collection_portfolio_page(
  p_unit_code text, p_portfolio text, p_after_id bigint, p_limit integer
) returns table (
  id bigint, unit_id bigint, unit_name text, unit_code text, patient_id bigint, patient_name text,
  phone text, installment_id bigint, installment_number integer, due_date date, open_amount numeric,
  eligible_at date, status text, responsible_user_id uuid, responsible_name text, next_action_at timestamptz,
  protested_at timestamptz, notes text, installment_status text, updated_at timestamptz,
  source_verified_at timestamptz, overdue_count bigint, is_eligible boolean
)
language sql stable security invoker set search_path = ''
as $$
  select * from private.collection_portfolio_page(p_unit_code, p_portfolio, p_after_id, p_limit);
$$;

revoke all on function private.collection_portfolio_page(text, text, bigint, integer),
  public.get_collection_portfolio_page(text, text, bigint, integer) from public, anon, authenticated;
grant execute on function private.collection_portfolio_page(text, text, bigint, integer),
  public.get_collection_portfolio_page(text, text, bigint, integer) to authenticated;
