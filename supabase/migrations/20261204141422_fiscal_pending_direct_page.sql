-- Reconcile sparse pending evidence directly when no date or patient is selected.
create or replace function private.fiscal_pending_boleto_history(p_unit_code text, p_offset integer)
returns table (
  installment_id bigint,
  patient_name text,
  unit_name text,
  installment_number integer,
  due_date date,
  paid_at timestamptz,
  paid_amount numeric,
  invoice_status text,
  invoice_issued_at timestamptz,
  renegotiation_status text,
  total_count bigint,
  invoice_id text,
  sent_at timestamptz,
  days_waiting integer
)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan'
as $function$
declare
  v_unit_ids bigint[];
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if not exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.is_active
      and p.role <> 'suporte' and p.operational_area is distinct from 'support'
  ) then
    raise exception using errcode = '42501', message = 'Seu acesso não permite consultar notas fiscais.';
  end if;
  if (p_unit_code is not null and p_unit_code not in ('sorocaba', 'salto_de_pirapora'))
    or p_offset is null or p_offset < 0
  then
    raise exception using errcode = '22023', message = 'Filtros fiscais inválidos.';
  end if;

  select array_agg(u.id) into v_unit_ids
  from public.units u
  where u.is_active and (p_unit_code is null or u.code = p_unit_code)
    and private.has_unit_access(u.id);
  if v_unit_ids is null then
    raise exception using errcode = '42501', message = 'Seu acesso não permite consultar esta unidade.';
  end if;

  return query
  with fiscal_by_title as materialized (
    select src.unit_id, btrim(src.payload->>'ReferenceId') as payment_id,
      btrim(src.payload->>'PatientId') as patient_reference,
      count(*) filter (
        where src.external_id = nullif(btrim(src.payload->>'InvoiceId'), '')
          and private.normalize_match_text(src.payload->>'Status') in ('autorized', 'authorized', 'autorizada', 'autorizado')
      ) as authorized_count
    from private.clinicorp_inbox src
    where src.unit_id = any(v_unit_ids) and src.entity_type = 'invoice'
      and private.normalize_match_text(src.payload->>'Type') = 'nfse'
      and nullif(btrim(src.payload->>'ReferenceId'), '') is not null
    group by src.unit_id, btrim(src.payload->>'ReferenceId'), btrim(src.payload->>'PatientId')
  ),
  evidence_keys as materialized (
    select f.unit_id, f.payment_id from fiscal_by_title f
    union
    select s.unit_id, s.clinicorp_payment_id
    from public.clinicorp_payment_snapshot s
    where s.unit_id = any(v_unit_ids) and s.source_presence = 'present'
      and s.payment_confirmed and not s.cancelled and s.payment_form ilike '%boleto%'
      and lower(btrim(s.raw->>'InvoiceId')) not in ('', 'null', 'undefined', '0', '-')
    union
    select pay.unit_id, pay.clinicorp_payment_id
    from public.payments pay
    where pay.unit_id = any(v_unit_ids) and pay.source = 'clinicorp' and pay.status = 'confirmed'
      and pay.payment_method = 'boleto' and upper(btrim(pay.raw_data->>'PaymentConfirmed')) = 'X'
      and lower(btrim(pay.raw_data->>'InvoiceId')) not in ('', 'null', 'undefined', '0', '-')
  ),
  receipt_candidates as materialized (
    select k.unit_id, k.payment_id,
      pay.installment_id as legacy_installment_id,
      case when s.clinicorp_payment_id is not null then s.clinicorp_patient_id
           else nullif(btrim(pay.raw_data->>'PatientId'), '') end as patient_reference,
      case when s.clinicorp_payment_id is not null then
          coalesce(private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate'), private.fiscal_clinicorp_day(s.raw->>'ReceivedDate'))
        else coalesce(private.fiscal_clinicorp_day(pay.raw_data->>'ConfirmedDate'), private.fiscal_clinicorp_day(pay.raw_data->>'ReceivedDate'))
        end as receipt_day,
      case when s.clinicorp_payment_id is not null then lower(btrim(s.raw->>'InvoiceId'))
           else lower(btrim(pay.raw_data->>'InvoiceId')) end as advertised_invoice
    from evidence_keys k
    left join lateral (
      select snap.clinicorp_payment_id, snap.clinicorp_patient_id, snap.source_presence,
        snap.payment_confirmed, snap.cancelled, snap.payment_form, snap.raw
      from public.clinicorp_payment_snapshot snap
      where snap.unit_id = k.unit_id and snap.clinicorp_payment_id = k.payment_id
      limit 1
    ) s on true
    left join lateral (
      select payment.clinicorp_payment_id, payment.installment_id, payment.raw_data
      from public.payments payment
      where s.clinicorp_payment_id is null
        and payment.unit_id = k.unit_id and payment.clinicorp_payment_id = k.payment_id
        and payment.source = 'clinicorp' and payment.status = 'confirmed' and payment.payment_method = 'boleto'
        and upper(btrim(payment.raw_data->>'PaymentConfirmed')) = 'X'
      limit 1
    ) pay on true
    where (s.source_presence = 'present' and s.payment_confirmed and not s.cancelled and s.payment_form ilike '%boleto%')
      or (pay.clinicorp_payment_id is not null and pay.installment_id is not null)
  ),
  pending_keys as materialized (
    select receipt.unit_id, receipt.payment_id, receipt.patient_reference, receipt.receipt_day, receipt.legacy_installment_id
    from receipt_candidates receipt
    left join fiscal_by_title fiscal on fiscal.unit_id = receipt.unit_id
      and fiscal.payment_id = receipt.payment_id and fiscal.patient_reference = receipt.patient_reference
    where coalesce(fiscal.authorized_count, 0) <> 1
      and (fiscal.payment_id is not null or receipt.advertised_invoice not in ('', 'null', 'undefined', '0', '-'))
  ),
  page as materialized (
    select k.unit_id, k.receipt_day, paid.id, paid.patient_id, paid.installment_number, paid.due_date, paid.paid_amount
    from pending_keys k
    join lateral (
      select ip.id, pu.patient_id, ip.installment_number, ip.due_date, ip.paid_amount
      from public.installments ip
      join public.payment_plans pp on pp.id = ip.payment_plan_id and pp.unit_id = ip.unit_id
        and pp.source = 'clinicorp'
      join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = ip.unit_id
        and pu.clinicorp_patient_id = k.patient_reference
      where ip.unit_id = k.unit_id and ip.clinicorp_installment_id = k.payment_id
        and (k.legacy_installment_id is null or ip.id = k.legacy_installment_id)
        and ip.source = 'clinicorp' and ip.status = 'paid' and ip.clinicorp_source_state = 'paid'
        and ip.confirmed_at is not null and ip.paid_amount > 0
      limit 1
    ) paid on true
    order by k.receipt_day desc nulls last, paid.id desc
    limit 51 offset p_offset
  )
  select entry.id, pat.full_name, u.name, entry.installment_number::integer, entry.due_date,
    entry.receipt_day::timestamp at time zone 'America/Sao_Paulo', entry.paid_amount, 'pending'::text,
    null::timestamptz, negotiation.outcome, null::bigint, null::text, null::timestamptz,
    case when entry.receipt_day is not null then greatest(v_today - entry.receipt_day, 0) end
  from page entry
  join public.patients pat on pat.id = entry.patient_id
  join public.units u on u.id = entry.unit_id
  left join lateral (
    select event.outcome
    from public.collection_cases cc
    join public.collection_interactions event on event.unit_id = cc.unit_id and event.collection_case_id = cc.id
    where cc.unit_id = entry.unit_id and cc.installment_id = entry.id and event.outcome in ('negotiation', 'renegotiated')
    order by event.occurred_at desc, event.id desc
    limit 1
  ) negotiation on true
  order by entry.receipt_day desc nulls last, entry.id desc;
end;
$function$;

revoke all on function private.fiscal_pending_boleto_history(text, integer) from public, anon, authenticated;
grant execute on function private.fiscal_pending_boleto_history(text, integer) to authenticated;

create or replace function public.get_fiscal_paid_boleto_queue(
  p_unit_code text default null,
  p_month date default null,
  p_patient_query text default '',
  p_status text default 'all',
  p_offset integer default 0
)
returns table (
  installment_id bigint,
  patient_name text,
  unit_name text,
  installment_number integer,
  due_date date,
  paid_at timestamptz,
  paid_amount numeric,
  invoice_status text,
  invoice_issued_at timestamptz,
  renegotiation_status text,
  total_count bigint,
  invoice_id text,
  sent_at timestamptz,
  days_waiting integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
begin
  if p_month is null and private.normalize_match_text(left(coalesce(p_patient_query, ''), 160)) = '' then
    if p_status = 'pending' then
      return query select * from private.fiscal_pending_boleto_history(p_unit_code, p_offset);
    else
      return query select * from private.fiscal_paid_boleto_history(p_unit_code, p_status, p_offset);
    end if;
  else
    return query select * from private.fiscal_paid_boleto_queue(p_unit_code, p_month, p_patient_query, p_status, p_offset);
  end if;
end;
$function$;
