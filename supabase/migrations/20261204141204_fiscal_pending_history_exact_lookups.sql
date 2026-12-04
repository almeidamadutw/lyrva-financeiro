-- Keep sparse fiscal history on exact indexed receipt keys.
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
      left join lateral (
        select snap.clinicorp_payment_id, snap.source_presence, snap.payment_confirmed,
          snap.cancelled, snap.payment_form, snap.raw
        from public.clinicorp_payment_snapshot snap
        where snap.unit_id = k.unit_id and snap.clinicorp_payment_id = k.payment_id
        limit 1
      ) s on true
      left join lateral (
        select payment.clinicorp_payment_id, payment.raw_data
        from public.payments payment
        where s.clinicorp_payment_id is null
          and payment.unit_id = k.unit_id and payment.clinicorp_payment_id = k.payment_id
          and payment.source = 'clinicorp' and payment.status = 'confirmed' and payment.payment_method = 'boleto'
          and upper(btrim(payment.raw_data->>'PaymentConfirmed')) = 'X'
        limit 1
      ) pay on true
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

