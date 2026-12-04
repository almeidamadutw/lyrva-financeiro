set local lock_timeout = '2s';

-- Historical requests walk paid-date index ranges instead of counting across all years.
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
  v_undated_slice boolean := p_month = date '0001-01-01';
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
      and (v_month is null
        or v_undated_slice and receipt.receipt_day is null
        or not v_undated_slice and receipt.receipt_day >= v_month and receipt.receipt_day < v_next_month)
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
      and (v_month is null
        or v_undated_slice and receipt.receipt_day is null
        or not v_undated_slice and receipt.receipt_day >= v_month and receipt.receipt_day < v_next_month)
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

create index if not exists clinicorp_snapshot_paid_boleto_advertised_nf_idx
  on public.clinicorp_payment_snapshot (unit_id, clinicorp_payment_id)
  where source_presence = 'present' and payment_confirmed and not cancelled
    and payment_form ilike '%boleto%'
    and lower(btrim(raw->>'InvoiceId')) not in ('', 'null', 'undefined', '0', '-');

create index if not exists clinicorp_payment_boleto_advertised_nf_idx
  on public.payments (unit_id, clinicorp_payment_id)
  where source = 'clinicorp' and status = 'confirmed' and payment_method = 'boleto'
    and upper(btrim(raw_data->>'PaymentConfirmed')) = 'X'
    and lower(btrim(raw_data->>'InvoiceId')) not in ('', 'null', 'undefined', '0', '-');

create or replace function private.fiscal_paid_boleto_history(
  p_unit_code text,
  p_status text,
  p_offset integer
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
  v_start date;
  v_stop date;
  v_months date[];
  v_include_undated boolean;
  v_month date;
  v_page jsonb;
  v_month_count bigint;
  v_skip_remaining integer := p_offset;
  v_chunk_offset integer;
  v_remaining integer := 51;
  v_returned integer;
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

  if p_status in ('all', 'unissued') then
    -- The endpoints come from per-unit index seeks. Months are then loaded
    -- newest first and the function stops as soon as the page is complete.
    select min(bounds.first_day), max(bounds.last_day) into v_start, v_stop
    from unnest(v_unit_ids) as unit_ids(id)
    cross join lateral (
      with endpoints as (
        (select coalesce(private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate'), private.fiscal_clinicorp_day(s.raw->>'ReceivedDate')) as day
         from public.clinicorp_payment_snapshot s
         where s.unit_id = unit_ids.id and s.source_presence = 'present'
           and s.payment_confirmed and not s.cancelled and s.payment_form ilike '%boleto%'
           and coalesce(private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate'), private.fiscal_clinicorp_day(s.raw->>'ReceivedDate')) is not null
         order by day limit 1)
        union all
        (select coalesce(private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate'), private.fiscal_clinicorp_day(s.raw->>'ReceivedDate')) as day
         from public.clinicorp_payment_snapshot s
         where s.unit_id = unit_ids.id and s.source_presence = 'present'
           and s.payment_confirmed and not s.cancelled and s.payment_form ilike '%boleto%'
           and coalesce(private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate'), private.fiscal_clinicorp_day(s.raw->>'ReceivedDate')) is not null
         order by day desc limit 1)
        union all
        (select coalesce(private.fiscal_clinicorp_day(pay.raw_data->>'ConfirmedDate'), private.fiscal_clinicorp_day(pay.raw_data->>'ReceivedDate')) as day
         from public.payments pay
         where pay.unit_id = unit_ids.id and pay.source = 'clinicorp' and pay.status = 'confirmed'
           and pay.payment_method = 'boleto' and upper(btrim(pay.raw_data->>'PaymentConfirmed')) = 'X'
           and coalesce(private.fiscal_clinicorp_day(pay.raw_data->>'ConfirmedDate'), private.fiscal_clinicorp_day(pay.raw_data->>'ReceivedDate')) is not null
         order by day limit 1)
        union all
        (select coalesce(private.fiscal_clinicorp_day(pay.raw_data->>'ConfirmedDate'), private.fiscal_clinicorp_day(pay.raw_data->>'ReceivedDate')) as day
         from public.payments pay
         where pay.unit_id = unit_ids.id and pay.source = 'clinicorp' and pay.status = 'confirmed'
           and pay.payment_method = 'boleto' and upper(btrim(pay.raw_data->>'PaymentConfirmed')) = 'X'
           and coalesce(private.fiscal_clinicorp_day(pay.raw_data->>'ConfirmedDate'), private.fiscal_clinicorp_day(pay.raw_data->>'ReceivedDate')) is not null
         order by day desc limit 1)
      )
      select min(day) as first_day, max(day) as last_day from endpoints
    ) bounds;
    v_months := array(
      select series.month_start::date
      from generate_series(date_trunc('month', v_start::timestamp), date_trunc('month', v_stop::timestamp), interval '1 month') series(month_start)
      order by series.month_start desc
    );
    v_include_undated := true;
  else
    -- Sparse queues start with their evidence and only visit months that can
    -- contain a matching row. The per-month read still checks exact linkage.
    with source_keys as materialized (
      select src.unit_id, btrim(src.payload->>'ReferenceId') as payment_id
      from private.clinicorp_inbox src
      where p_status in ('issued', 'pending') and src.unit_id = any(v_unit_ids) and src.entity_type = 'invoice'
        and private.normalize_match_text(src.payload->>'Type') = 'nfse'
        and (p_status = 'pending' or private.normalize_match_text(src.payload->>'Status') in ('autorized', 'authorized', 'autorizada', 'autorizado'))
      union
      select s.unit_id, s.clinicorp_payment_id
      from public.clinicorp_payment_snapshot s
      where p_status = 'pending' and s.unit_id = any(v_unit_ids)
        and s.source_presence = 'present' and s.payment_confirmed and not s.cancelled
        and s.payment_form ilike '%boleto%'
        and lower(btrim(s.raw->>'InvoiceId')) not in ('', 'null', 'undefined', '0', '-')
      union
      select pay.unit_id, pay.clinicorp_payment_id
      from public.payments pay
      where p_status = 'pending' and pay.unit_id = any(v_unit_ids)
        and pay.source = 'clinicorp' and pay.status = 'confirmed' and pay.payment_method = 'boleto'
        and upper(btrim(pay.raw_data->>'PaymentConfirmed')) = 'X'
        and lower(btrim(pay.raw_data->>'InvoiceId')) not in ('', 'null', 'undefined', '0', '-')
      union
      select i.unit_id, i.clinicorp_installment_id
      from public.collection_interactions event
      join public.collection_cases cc on cc.unit_id = event.unit_id and cc.id = event.collection_case_id
      join public.installments i on i.unit_id = cc.unit_id and i.id = cc.installment_id
      where p_status = 'renegotiated' and event.unit_id = any(v_unit_ids)
        and event.outcome in ('negotiation', 'renegotiated')
        and i.source = 'clinicorp' and i.clinicorp_source_state = 'paid' and i.status = 'paid'
      union
      select i.unit_id, i.clinicorp_installment_id
      from private.invoice_deliveries proof
      join public.installments i on i.unit_id = proof.unit_id and i.id = proof.installment_id
      where p_status = 'sent' and proof.unit_id = any(v_unit_ids)
    ),
    matching_days as (
      select case when s.clinicorp_payment_id is not null then
          coalesce(private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate'), private.fiscal_clinicorp_day(s.raw->>'ReceivedDate'))
        else coalesce(private.fiscal_clinicorp_day(pay.raw_data->>'ConfirmedDate'), private.fiscal_clinicorp_day(pay.raw_data->>'ReceivedDate'))
        end as received_day
      from source_keys k
      left join public.clinicorp_payment_snapshot s
        on s.unit_id = k.unit_id and s.clinicorp_payment_id = k.payment_id
      left join public.payments pay on s.clinicorp_payment_id is null
        and pay.unit_id = k.unit_id and pay.clinicorp_payment_id = k.payment_id
        and pay.source = 'clinicorp' and pay.status = 'confirmed' and pay.payment_method = 'boleto'
        and upper(btrim(pay.raw_data->>'PaymentConfirmed')) = 'X'
      where (s.source_presence = 'present' and s.payment_confirmed and not s.cancelled and s.payment_form ilike '%boleto%')
        or pay.clinicorp_payment_id is not null
    ),
    matching_months as (
      select distinct date_trunc('month', d.received_day::timestamp)::date as first_day
      from matching_days d
    )
    select array_agg(m.first_day order by m.first_day desc) filter (where m.first_day is not null),
      coalesce(bool_or(m.first_day is null), false)
    into v_months, v_include_undated
    from matching_months m;
  end if;

  v_months := coalesce(v_months, array[]::date[]);
  if v_include_undated then
    v_months := array_append(v_months, date '0001-01-01');
  end if;

  foreach v_month in array v_months loop
    select jsonb_agg(to_jsonb(q) order by q.paid_at desc nulls last, q.installment_id desc), max(q.total_count)
      into v_page, v_month_count
    from private.fiscal_paid_boleto_queue(p_unit_code, v_month, '', p_status, 0) q;
    if v_month_count is null then continue; end if;
    if v_month_count <= v_skip_remaining then
      v_skip_remaining := v_skip_remaining - v_month_count::integer;
      continue;
    end if;

    v_chunk_offset := v_skip_remaining;
    v_skip_remaining := 0;
    if v_chunk_offset = 0 then
      return query
      select rec.installment_id, rec.patient_name, rec.unit_name, rec.installment_number,
        rec.due_date, rec.paid_at, rec.paid_amount, rec.invoice_status, rec.invoice_issued_at,
        rec.renegotiation_status, null::bigint, rec.invoice_id, rec.sent_at, rec.days_waiting
      from jsonb_to_recordset(v_page) as rec(
        installment_id bigint, patient_name text, unit_name text, installment_number integer,
        due_date date, paid_at timestamptz, paid_amount numeric, invoice_status text,
        invoice_issued_at timestamptz, renegotiation_status text, invoice_id text,
        sent_at timestamptz, days_waiting integer
      )
      order by rec.paid_at desc nulls last, rec.installment_id desc
      limit v_remaining;
      get diagnostics v_returned = row_count;
      v_remaining := v_remaining - v_returned;
      v_chunk_offset := v_returned;
    end if;

    while v_remaining > 0 and v_chunk_offset < v_month_count loop
      return query
      select q.installment_id, q.patient_name, q.unit_name, q.installment_number,
        q.due_date, q.paid_at, q.paid_amount, q.invoice_status, q.invoice_issued_at,
        q.renegotiation_status, null::bigint, q.invoice_id, q.sent_at, q.days_waiting
      from private.fiscal_paid_boleto_queue(p_unit_code, v_month, '', p_status, v_chunk_offset) q
      order by q.paid_at desc nulls last, q.installment_id desc
      limit v_remaining;
      get diagnostics v_returned = row_count;
      exit when v_returned = 0;
      v_remaining := v_remaining - v_returned;
      v_chunk_offset := v_chunk_offset + v_returned;
    end loop;
    exit when v_remaining = 0;
  end loop;
end;
$function$;

revoke all on function private.fiscal_paid_boleto_history(text, text, integer) from public, anon, authenticated;
grant execute on function private.fiscal_paid_boleto_history(text, text, integer) to authenticated;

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
    return query select * from private.fiscal_paid_boleto_history(p_unit_code, p_status, p_offset);
  else
    return query select * from private.fiscal_paid_boleto_queue(p_unit_code, p_month, p_patient_query, p_status, p_offset);
  end if;
end;
$function$;

