-- Select and sort eligible patient-unit links BEFORE evaluating their financial plans.
-- Both source views use security_invoker. Keep the caller's RLS on every table.
create or replace function public.get_patient_directory_page(
  p_unit_code text, p_status text, p_query text, p_offset integer
) returns table (
  patient_unit_id bigint, patient_id bigint, unit_id bigint, unit_name text,
  full_name text, cpf text, treatment text, payment_method text, plan_amount numeric,
  tax_receipt_ir boolean, invoice_frequency text, invoice_disabled boolean,
  settled_at timestamptz, settlement_state text, clinicorp_url text, total_count bigint
)
language sql stable security invoker set search_path = ''
as $$
  with selected as materialized (
    select s.patient_unit_id, s.settlement_state, s.clinicorp_url, n.sort_key,
      count(*) over () as total_count
    from public.patient_settlement_status s
    join public.patients p on p.id = s.patient_id
    cross join lateral (
      select translate(lower(btrim(p.full_name)), 'áàãâäéèêëíìîïóòõôöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') as sort_key
    ) n
    where (p_unit_code is null or s.unit_code = p_unit_code)
      and (p_status = 'all' or s.settlement_state = p_status)
      and strpos(n.sort_key, translate(lower(btrim(coalesce(p_query, ''))), 'áàãâäéèêëíìîïóòõôöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')) > 0
    order by n.sort_key, s.patient_unit_id
    limit 50 offset greatest(p_offset, 0)
  )
  select d.patient_unit_id, d.patient_id, d.unit_id, d.unit_name,
    d.full_name, d.cpf, d.treatment, d.payment_method, d.plan_amount,
    d.tax_receipt_ir, d.invoice_frequency, d.invoice_disabled,
    d.settled_at, s.settlement_state, s.clinicorp_url, s.total_count
  from selected s
  cross join lateral (
    select * from public.patient_directory pd where pd.patient_unit_id = s.patient_unit_id limit 1
  ) d
  order by s.sort_key, s.patient_unit_id;
$$;

revoke all on function public.get_patient_directory_page(text, text, text, integer) from public, anon;
grant execute on function public.get_patient_directory_page(text, text, text, integer) to authenticated;
