set local lock_timeout = '2s';

create or replace function private.fiscal_clinicorp_day(p_value text)
returns date
language sql
immutable
strict
parallel safe
set search_path = ''
as $function$
  select case
    when parts.year_part between 1 and 9999 and parts.month_part between 1 and 12
      and parts.day_part between 1 and 31
    then case
      when extract(month from make_date(parts.year_part, parts.month_part, 1) + (parts.day_part - 1)) = parts.month_part
      then make_date(parts.year_part, parts.month_part, 1) + (parts.day_part - 1)
    end
  end
  from (select regexp_match(left(btrim(p_value), 10), '^([0-9]{4})-([0-9]{2})-([0-9]{2})$') as parts) normalized
  cross join lateral (select normalized.parts[1]::integer as year_part,
    normalized.parts[2]::integer as month_part, normalized.parts[3]::integer as day_part) parts;
$function$;

revoke all on function private.fiscal_clinicorp_day(text) from public, anon, authenticated;
grant execute on function private.fiscal_clinicorp_day(text) to authenticated, service_role;

create index if not exists clinicorp_snapshot_paid_boleto_day_idx
  on public.clinicorp_payment_snapshot (
    unit_id,
    (coalesce(private.fiscal_clinicorp_day(raw->>'ConfirmedDate'), private.fiscal_clinicorp_day(raw->>'ReceivedDate'))),
    clinicorp_patient_id,
    clinicorp_payment_id
  )
  where source_presence = 'present' and payment_confirmed and not cancelled and payment_form ilike '%boleto%';

create index if not exists clinicorp_confirmed_boleto_patient_idx
  on public.payments (
    unit_id,
    (nullif(btrim(raw_data->>'PatientId'), '')),
    clinicorp_payment_id
  ) include (installment_id)
  where source = 'clinicorp' and status = 'confirmed' and payment_method = 'boleto'
    and upper(btrim(raw_data->>'PaymentConfirmed')) = 'X';

create index if not exists clinicorp_confirmed_boleto_day_idx
  on public.payments (
    unit_id,
    (coalesce(private.fiscal_clinicorp_day(raw_data->>'ConfirmedDate'), private.fiscal_clinicorp_day(raw_data->>'ReceivedDate'))),
    clinicorp_payment_id
  )
  where source = 'clinicorp' and status = 'confirmed' and payment_method = 'boleto'
    and upper(btrim(raw_data->>'PaymentConfirmed')) = 'X';

create or replace function private.fiscal_paid_boleto_queue(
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
security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan'
as $function$
declare
  v_unit_ids bigint[];
  v_month date;
  v_next_month date;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_terms text[];
  v_patient_unit_ids bigint[];
begin
  if not exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.is_active
      and p.role <> 'suporte' and p.operational_area is distinct from 'support'
  ) then
    raise exception using errcode = '42501', message = 'Seu acesso não permite consultar notas fiscais.';
  end if;
  if (p_unit_code is not null and p_unit_code not in ('sorocaba', 'salto_de_pirapora'))
    or p_status is null or p_status not in ('all', 'unissued', 'issued', 'pending', 'renegotiated', 'sent')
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
  v_next_month := (v_month + interval '1 month')::date;
  v_terms := array(
    select normalized.term
    from regexp_split_to_table(left(coalesce(p_patient_query, ''), 160), '[[:space:]]+') word
    cross join lateral (select private.normalize_match_text(word) as term) normalized
    where normalized.term <> ''
  );
  if cardinality(v_terms) > 0 then
    select array_agg(pu.id) into v_patient_unit_ids
    from public.patient_units pu join public.patients patient on patient.id = pu.patient_id
    where pu.unit_id = any(v_unit_ids) and pu.clinicorp_patient_id is not null
      and not exists (
        select 1 from unnest(v_terms) term
        where strpos(private.normalize_match_text(patient.full_name), term) = 0
      );
    if v_patient_unit_ids is null then return; end if;
  end if;

  return query
  with matching_patients as materialized (
    select pu.id, pu.unit_id, pu.clinicorp_patient_id, patient.full_name, u.name as company_name
    from public.patient_units pu
    join public.patients patient on patient.id = pu.patient_id
    join public.units u on u.id = pu.unit_id
    where pu.unit_id = any(v_unit_ids) and pu.clinicorp_patient_id is not null
      and (v_patient_unit_ids is null or pu.id = any(v_patient_unit_ids))
  ),
  snapshot_boletos as materialized (
    -- Use the positive Clinicorp snapshot and narrow the paid candidates before
    -- joining the installments. Its current fields supersede older payment payloads.
    select p.id as patient_unit_id, p.full_name, p.company_name, p.clinicorp_patient_id,
      s.unit_id, s.clinicorp_payment_id, receipt.receipt_day,
      nullif(btrim(s.raw->>'InvoiceId'), '') as advertised_invoice
    from matching_patients p
    join public.clinicorp_payment_snapshot s
      on s.unit_id = p.unit_id and s.clinicorp_patient_id = p.clinicorp_patient_id
    cross join lateral (select coalesce(
      private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate'),
      private.fiscal_clinicorp_day(s.raw->>'ReceivedDate')
    ) as receipt_day) receipt
    where s.unit_id = any(v_unit_ids)
      and s.source_presence = 'present' and s.payment_confirmed and not s.cancelled
      and s.payment_form ilike '%boleto%'
      and (v_month is null or receipt.receipt_day >= v_month and receipt.receipt_day < v_next_month)
  ),
  snapshot_titles as (
    select i.id, i.unit_id, i.clinicorp_installment_id, i.installment_number,
      i.due_date, i.paid_amount, s.full_name, s.company_name, s.clinicorp_patient_id,
      s.receipt_day, s.advertised_invoice
    from snapshot_boletos s
    join lateral (
      -- Look up the exact key, avoiding a scan of the entire installment table
      -- for a single patient or narrow receipt period.
      select ip.id, ip.unit_id, ip.clinicorp_installment_id, ip.installment_number,
        ip.due_date, ip.paid_amount
      from public.installments ip
      join public.payment_plans pp on pp.id = ip.payment_plan_id and pp.unit_id = ip.unit_id
        and pp.patient_unit_id = s.patient_unit_id and pp.source = 'clinicorp'
      where ip.unit_id = s.unit_id and ip.clinicorp_installment_id = s.clinicorp_payment_id
        and ip.source = 'clinicorp' and ip.status = 'paid' and ip.clinicorp_source_state = 'paid'
        and ip.confirmed_at is not null and ip.paid_amount > 0
      limit 1
    ) i on true
  ),
  legacy_keys as materialized (
    select p.id as patient_unit_id, p.full_name, p.company_name, p.clinicorp_patient_id,
      pay.unit_id, pay.installment_id, pay.clinicorp_payment_id, receipt.receipt_day,
      nullif(btrim(pay.raw_data->>'InvoiceId'), '') as advertised_invoice
    from matching_patients p
    join public.payments pay on pay.unit_id = p.unit_id
      and nullif(btrim(pay.raw_data->>'PatientId'), '') = p.clinicorp_patient_id
    cross join lateral (select coalesce(
      private.fiscal_clinicorp_day(pay.raw_data->>'ConfirmedDate'),
      private.fiscal_clinicorp_day(pay.raw_data->>'ReceivedDate')
    ) as receipt_day) receipt
    where pay.unit_id = any(v_unit_ids)
      and pay.source = 'clinicorp' and pay.status = 'confirmed' and pay.payment_method = 'boleto'
      and upper(btrim(pay.raw_data->>'PaymentConfirmed')) = 'X'
      and (v_month is null or receipt.receipt_day >= v_month and receipt.receipt_day < v_next_month)
      and not exists (
        select 1 from public.clinicorp_payment_snapshot s
        where s.unit_id = pay.unit_id and s.clinicorp_payment_id = pay.clinicorp_payment_id
      )
  ),
  legacy_titles as (
    -- An exact confirmed legacy payment is used only when the title has no
    -- snapshot. A negative, cancelled or conflicting snapshot is never bypassed.
    select i.id, i.unit_id, i.clinicorp_installment_id, i.installment_number,
      i.due_date, i.paid_amount, p.full_name, p.company_name, p.clinicorp_patient_id,
      p.receipt_day, p.advertised_invoice
    from legacy_keys p
    join public.installments i on i.id = p.installment_id and i.unit_id = p.unit_id
      and i.clinicorp_installment_id = p.clinicorp_payment_id
    join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
      and pp.patient_unit_id = p.patient_unit_id and pp.source = 'clinicorp'
    where i.source = 'clinicorp' and i.status = 'paid' and i.clinicorp_source_state = 'paid'
      and i.confirmed_at is not null and i.paid_amount > 0
  ),
  paid_titles as (
    select * from snapshot_titles
    union all
    select * from legacy_titles
  ),
  fiscal_documents as materialized (
    select src.unit_id, btrim(src.payload->>'ReferenceId') as payment_reference,
      btrim(src.payload->>'PatientId') as patient_reference, src.external_id,
      (src.external_id = nullif(btrim(src.payload->>'InvoiceId'), '')
       and private.normalize_match_text(src.payload->>'Status') in ('autorized', 'authorized', 'autorizada', 'autorizado')) as authorized,
      private.fiscal_clinicorp_day(src.payload->>'Date') as authorized_day
    from private.clinicorp_inbox src
    where src.unit_id = any(v_unit_ids) and src.entity_type = 'invoice'
      and private.normalize_match_text(src.payload->>'Type') = 'nfse'
  ),
  fiscal_by_title as materialized (
    select doc.unit_id, doc.payment_reference, doc.patient_reference,
      count(*) as document_count,
      count(*) filter (where doc.authorized) as authorized_count,
      max(doc.external_id) filter (where doc.authorized) as authorized_id,
      max(doc.authorized_day) filter (where doc.authorized) as authorized_day
    from fiscal_documents doc
    group by doc.unit_id, doc.payment_reference, doc.patient_reference
  ),
  negotiations as materialized (
    select distinct on (cc.unit_id, cc.installment_id)
      cc.unit_id, cc.installment_id, event.outcome
    from public.collection_interactions event
    join public.collection_cases cc on cc.unit_id = event.unit_id and cc.id = event.collection_case_id
    where event.unit_id = any(v_unit_ids) and event.outcome in ('negotiation', 'renegotiated')
    order by cc.unit_id, cc.installment_id, event.occurred_at desc, event.id desc
  ),
  classified as (
    select title.*,
      case when fiscal.authorized_count = 1 then 'issued'
           when fiscal.document_count > 0 or lower(title.advertised_invoice) not in ('', 'null', 'undefined', '0', '-')
             then 'pending'
           else 'unissued' end as fiscal_status,
      case when fiscal.authorized_count = 1 then fiscal.authorized_id end as authorized_id,
      case when fiscal.authorized_count = 1 then fiscal.authorized_day end as authorized_day,
      negotiation.outcome as last_negotiation
    from paid_titles title
    left join fiscal_by_title fiscal
      on fiscal.unit_id = title.unit_id and fiscal.payment_reference = title.clinicorp_installment_id
      and fiscal.patient_reference = title.clinicorp_patient_id
    left join negotiations negotiation
      on negotiation.unit_id = title.unit_id and negotiation.installment_id = title.id
  ),
  page as (
    select entry.*, delivery.sent_at as delivered_at, count(*) over () as row_count
    from classified entry
    left join private.invoice_deliveries delivery
      on delivery.unit_id = entry.unit_id and delivery.installment_id = entry.id
      and delivery.invoice_id = entry.authorized_id
    where p_status = 'all' or entry.fiscal_status = p_status and p_status <> 'unissued'
      or (p_status = 'unissued' and entry.fiscal_status <> 'issued')
      or (p_status = 'renegotiated' and entry.last_negotiation is not null)
      or (p_status = 'sent' and delivery.sent_at is not null)
    order by entry.receipt_day desc nulls last, entry.id desc
    limit 50 offset p_offset
  )
  select entry.id, entry.full_name, entry.company_name, entry.installment_number::integer, entry.due_date,
    entry.receipt_day::timestamp at time zone 'America/Sao_Paulo', entry.paid_amount, entry.fiscal_status,
    entry.authorized_day::timestamp at time zone 'America/Sao_Paulo', entry.last_negotiation,
    entry.row_count, entry.authorized_id, entry.delivered_at,
    case when entry.fiscal_status <> 'issued' and entry.receipt_day is not null
      then greatest(v_today - entry.receipt_day, 0) end
  from page entry
  order by entry.receipt_day desc nulls last, entry.id desc;
end;
$function$;

revoke all on function private.fiscal_paid_boleto_queue(text, date, text, text, integer)
  from public, anon, authenticated;
grant execute on function private.fiscal_paid_boleto_queue(text, date, text, text, integer)
  to authenticated;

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
language sql
stable
security invoker
set search_path = ''
as $function$
  select * from private.fiscal_paid_boleto_queue(
    p_unit_code, p_month, p_patient_query, p_status, p_offset
  );
$function$;

revoke all on function public.get_fiscal_paid_boleto_queue(text, date, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.get_fiscal_paid_boleto_queue(text, date, text, text, integer)
  to authenticated;
