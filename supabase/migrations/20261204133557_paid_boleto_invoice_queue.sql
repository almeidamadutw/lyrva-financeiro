-- A paid boleto and its fiscal confirmation are independent records.
create or replace function private.paid_boleto_invoice_queue(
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
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '10s'
as $function$
declare
  v_unit_ids bigint[];
  v_month date;
  v_terms text[];
begin
  if not exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.is_active
      and p.role <> 'suporte' and p.operational_area is distinct from 'support'
  ) then
    raise exception using errcode = '42501', message = 'Seu acesso não permite consultar notas fiscais.';
  end if;
  if (p_unit_code is not null and p_unit_code not in ('sorocaba', 'salto_de_pirapora'))
    or p_status is null or p_status not in ('all', 'unissued', 'issued', 'pending', 'renegotiated')
    or (p_month is not null and not isfinite(p_month))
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

  v_month := date_trunc('month', p_month::timestamp)::date;
  v_terms := array(
    select normalized.term
    from regexp_split_to_table(left(coalesce(p_patient_query, ''), 160), '[[:space:]]+') word
    cross join lateral (select private.normalize_match_text(word) as term) normalized
    where normalized.term <> ''
  );

  return query
  with paid_titles as materialized (
    select i.id, i.unit_id, i.clinicorp_installment_id, i.installment_number, i.due_date,
      i.paid_amount, pat.full_name, u.name as company_name, pu.clinicorp_patient_id,
      receipt.receipt_day,
      coalesce(nullif(btrim(s.raw->>'InvoiceId'), ''), nullif(btrim(pay.raw_data->>'InvoiceId'), '')) as advertised_invoice
    from public.installments i
    join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
    join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = i.unit_id
    join public.patients pat on pat.id = pu.patient_id
    join public.units u on u.id = i.unit_id
    left join public.clinicorp_payment_snapshot s
      on s.unit_id = i.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
    left join public.payments pay
      on pay.unit_id = i.unit_id and pay.installment_id = i.id
      and pay.clinicorp_payment_id = i.clinicorp_installment_id
      and pay.source = 'clinicorp' and pay.status = 'confirmed'
    left join lateral (
      -- PaymentDate/PostDate can be the contract date for an entire plan.
      select candidate.day_text::date as receipt_day
      from (values
        (1, left(btrim(s.raw->>'ReceivedDate'), 10)),
        (2, left(btrim(pay.raw_data->>'ReceivedDate'), 10)),
        (3, left(btrim(s.raw->>'ConfirmedDate'), 10)),
        (4, left(btrim(pay.raw_data->>'ConfirmedDate'), 10))
      ) candidate(priority, day_text)
      where candidate.day_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and pg_input_is_valid(candidate.day_text, 'date')
      order by candidate.priority
      limit 1
    ) receipt on true
    where i.unit_id = any(v_unit_ids)
      and i.source = 'clinicorp' and i.status = 'paid' and i.clinicorp_source_state = 'paid'
      and i.confirmed_at is not null and i.paid_amount > 0 and pp.source = 'clinicorp'
      and pu.clinicorp_patient_id is not null
      and (
        (s.source_presence = 'present' and s.payment_confirmed and not s.cancelled
          and s.clinicorp_patient_id = pu.clinicorp_patient_id and s.payment_form ilike '%boleto%')
        or (s.clinicorp_payment_id is null and pay.payment_method = 'boleto'
          and upper(btrim(pay.raw_data->>'PaymentConfirmed')) = 'X'
          and nullif(btrim(pay.raw_data->>'PatientId'), '') = pu.clinicorp_patient_id)
      )
      and (v_month is null or (receipt.receipt_day >= v_month and receipt.receipt_day < v_month + interval '1 month'))
      and not exists (
        select 1 from unnest(v_terms) term
        where strpos(private.normalize_match_text(pat.full_name), term) = 0
      )
  ),
  fiscal_documents as materialized (
    select src.unit_id, btrim(src.payload->>'ReferenceId') as payment_reference,
      btrim(src.payload->>'PatientId') as patient_reference,
      (src.external_id = nullif(btrim(src.payload->>'InvoiceId'), '')
       and private.normalize_match_text(src.payload->>'Status') in ('autorized', 'authorized', 'autorizada', 'autorizado')) as authorized,
      left(btrim(src.payload->>'Date'), 10) as date_text
    from private.clinicorp_inbox src
    where src.unit_id = any(v_unit_ids) and src.entity_type = 'invoice'
      and private.normalize_match_text(src.payload->>'Type') = 'nfse'
  ),
  fiscal_by_title as (
    select doc.unit_id, doc.payment_reference, doc.patient_reference,
      count(*) as document_count,
      count(*) filter (where doc.authorized) as authorized_count,
      max(case when doc.authorized and doc.date_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                and pg_input_is_valid(doc.date_text, 'date') then doc.date_text::date end) as authorized_day
    from fiscal_documents doc
    group by doc.unit_id, doc.payment_reference, doc.patient_reference
  ),
  classified as (
    select title.*, fiscal.authorized_day,
      case when fiscal.authorized_count = 1 then 'issued'
           when fiscal.document_count > 0 or lower(title.advertised_invoice) not in ('', 'null', 'undefined', '0', '-')
             then 'pending'
           else 'unissued' end as fiscal_status,
      negotiation.outcome as last_negotiation
    from paid_titles title
    left join fiscal_by_title fiscal
      on fiscal.unit_id = title.unit_id and fiscal.payment_reference = title.clinicorp_installment_id
      and fiscal.patient_reference = title.clinicorp_patient_id
    left join lateral (
      select event.outcome
      from public.collection_cases cc
      join public.collection_interactions event
        on event.unit_id = cc.unit_id and event.collection_case_id = cc.id
      where cc.unit_id = title.unit_id and cc.installment_id = title.id
        and event.outcome in ('negotiation', 'renegotiated')
      order by event.occurred_at desc, event.id desc
      limit 1
    ) negotiation on true
  )
  select entry.id, entry.full_name, entry.company_name, entry.installment_number::integer, entry.due_date,
    entry.receipt_day::timestamp at time zone 'America/Sao_Paulo', entry.paid_amount, entry.fiscal_status,
    case when entry.fiscal_status = 'issued' then entry.authorized_day::timestamp at time zone 'America/Sao_Paulo' end,
    entry.last_negotiation, count(*) over ()
  from classified entry
  where p_status = 'all' or entry.fiscal_status = p_status
    or (p_status = 'renegotiated' and entry.last_negotiation is not null)
  order by entry.receipt_day desc nulls last, entry.id desc
  limit 50 offset p_offset;
end;
$function$;

revoke all on function private.paid_boleto_invoice_queue(text, date, text, text, integer)
  from public, anon, authenticated;
grant execute on function private.paid_boleto_invoice_queue(text, date, text, text, integer)
  to authenticated;

create or replace function public.get_paid_boleto_invoice_queue(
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
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $function$
  select * from private.paid_boleto_invoice_queue(
    p_unit_code, p_month, p_patient_query, p_status, p_offset
  );
$function$;

revoke all on function public.get_paid_boleto_invoice_queue(text, date, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.get_paid_boleto_invoice_queue(text, date, text, text, integer)
  to authenticated;
