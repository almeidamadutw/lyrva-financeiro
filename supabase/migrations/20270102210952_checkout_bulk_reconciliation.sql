CREATE OR REPLACE FUNCTION private.apply_checkout_window(p_token uuid, p_start date, p_rows jsonb, p_retry integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  src private.checkout_sources; received integer; next_month date:=(p_start+interval '1 month')::date;
begin
  select * into src from private.checkout_sources where request_id=p_token and requested_month=p_start and lease_until>now() and enabled for update;
  if not found then raise invalid_parameter_value using message='Janela de consulta vencida.'; end if;
  if p_rows is null then
    update private.checkout_sources set request_id=null,lease_until=null,last_error=true,
      retry_at=now()+make_interval(secs=>greatest(120,least(604800,p_retry))) where unit_id=src.unit_id;
    return -1;
  end if;
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>5000 or p_start is null
    or extract(day from p_start)<>1 or exists (
      select 1 from jsonb_array_elements(p_rows) x where (x->>'business') is distinct from src.business
        or (x->>'approved')::date not between p_start and next_month-1
        or coalesce(x->>'patient','') !~ '^[1-9][0-9]{0,31}$' or coalesce(x->>'plan','') !~ '^[1-9][0-9]{0,31}$'
        or coalesce(x->>'treatment','') !~ '^[1-9][0-9]{0,31}$'
    ) then raise invalid_parameter_value using message='Lote de orçamentos inválido.'; end if;
  -- A previously populated month vanishing entirely may signal an upstream error.
  if jsonb_array_length(p_rows)=0 and exists (
    select 1 from private.checkout_estimates where unit_id=src.unit_id and active and unlinked_header is null and approved_on>=p_start and approved_on<next_month
  ) then raise invalid_parameter_value using message='Mês sem dados após leitura com orçamentos.'; end if;

  insert into private.checkout_estimates as e(unit_id,patient,treatment,plan,patient_name,approved_on,notes,amount_cents)
  select src.unit_id,x.patient,x.treatment,x.plan,x.name,x.approved,x.notes,x.cents
    from jsonb_to_recordset(p_rows) x(patient text,treatment text,plan text,name text,approved date,notes text,cents bigint)
  on conflict(unit_id,patient,treatment,plan) do update
    set patient_name=excluded.patient_name,approved_on=excluded.approved_on,notes=excluded.notes,
        amount_cents=excluded.amount_cents,active=true,revision=e.revision+1,
        stage=case when e.stage='closed' then e.stage
          when e.amount_cents<>excluded.amount_cents or not e.active then 'review' else e.stage end
    where (e.patient_name,e.approved_on,e.notes,e.amount_cents,e.active) is distinct from
      (excluded.patient_name,excluded.approved_on,excluded.notes,excluded.amount_cents,true);
  received:=jsonb_array_length(p_rows);
  update private.checkout_estimates e set active=false,revision=revision+1
    where unit_id=src.unit_id and active and unlinked_header is null and approved_on>=p_start and approved_on<next_month
      and not exists(select 1 from jsonb_to_recordset(p_rows) x(patient text,treatment text,plan text)
        where (x.patient,x.treatment,x.plan)=(e.patient,e.treatment,e.plan));

  -- One approved plan per treatment. A newly approved revision supersedes any earlier month,
  -- even if the older period has not been refreshed yet.
  update private.checkout_estimates e set active=false,revision=revision+1
    where e.unit_id=src.unit_id and e.active and exists(
      select 1 from private.checkout_estimates newer where newer.unit_id=e.unit_id and newer.active
        and newer.patient=e.patient and newer.treatment=e.treatment and newer.approved_on>e.approved_on
    );

  perform private.capture_checkout_headers(src.unit_id,p_start,src.business);

  -- Re-evaluate both the selected month and any earlier budget whose postings changed.
  -- A future boleto can already have checkout. Receipt/payment flags do not enter this calculation.
  -- Large backlogs: read the unit once, including removed/cancelled postings
  -- when identifying changed patients. Keep the same two reconciliation keys.
  if src.refreshed_at is not null and exists (
    select 1 from public.clinicorp_payment_snapshot a where a.unit_id=src.unit_id
      and greatest(a.source_presence_checked_at,a.last_seen_at)>=src.refreshed_at-interval '2 minutes'
    offset 4999 limit 1
  ) then
    with movements as materialized (
      select a.clinicorp_patient_id as patient, a.raw->>'TreatmentId' as treatment,
        greatest(a.source_presence_checked_at,a.last_seen_at) as seen,
        case when a.source_presence='present' and not a.cancelled and a.amount>0
          and a.raw->>'ReceiverBusinessId'=src.business
          and coalesce(a.raw->>'CancelInstallment','')<>'X'
          and a.raw->>'PaymentHeaderId' ~ '^[1-9][0-9]*$'
          and a.raw->>'CheckOutDate' ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}'
        then round(100*a.amount) end as cents
      from public.clinicorp_payment_snapshot a
      where a.unit_id=src.unit_id
    ), treatment_totals as materialized (
      select patient,treatment,max(seen) as seen,sum(cents)::bigint as cents
      from movements group by patient,treatment
    ), changed as materialized (
      select distinct patient from treatment_totals
      where src.refreshed_at is not null and seen>=src.refreshed_at-interval '2 minutes'
    ), budgets as materialized (
      select e.id,e.patient,e.treatment,e.unlinked_header from private.checkout_estimates e
      where e.unit_id=src.unit_id and e.active and (e.approved_on between p_start and next_month-1 or
        e.patient in (select patient from changed))
    ), totals as materialized (
      select b.id,coalesce(case when b.unlinked_header is null then t.cents else (
          select sum(round(100*a.amount))::bigint from public.clinicorp_payment_snapshot a
          where a.unit_id=src.unit_id and a.clinicorp_patient_id=b.patient
            and a.source_presence='present' and not a.cancelled and a.amount>0
            and a.raw->>'PaymentHeaderId'=b.unlinked_header
            and a.raw->>'ReceiverBusinessId'=src.business
            and coalesce(a.raw->>'CancelInstallment','')<>'X'
            and a.raw->>'PaymentHeaderId' ~ '^[1-9][0-9]*$'
            and a.raw->>'CheckOutDate' ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}'
        ) end,0) as cents
      from budgets b left join treatment_totals t on b.patient=t.patient and b.treatment=t.treatment
    )
    update private.checkout_estimates e set checkout_cents=t.cents,revision=revision+1,
      stage=case when e.stage='closed' then e.stage
        when t.cents>=e.amount_cents or e.checkout_cents>=e.amount_cents then 'review'
        when e.report_on is not null and t.cents=0 and not exists(select 1 from private.checkout_events x
          where x.estimate_id=e.id and x.field='stage') then 'review' else e.stage end
      from totals t where t.id=e.id and t.cents<>e.checkout_cents;
  else
    with changed as materialized (
      select distinct a.clinicorp_patient_id patient from public.clinicorp_payment_snapshot a
        where a.unit_id=src.unit_id and src.refreshed_at is not null and
          greatest(a.source_presence_checked_at,a.last_seen_at)>=src.refreshed_at-interval '2 minutes'
    ), budgets as materialized (
      select e.id,e.patient,e.treatment,e.unlinked_header from private.checkout_estimates e
      where e.unit_id=src.unit_id and e.active and (e.approved_on between p_start and next_month-1 or
        e.patient in (select patient from changed))
    ), totals as materialized (
      select b.id,coalesce(d.cents,0) cents from budgets b
      left join lateral (
        select case when b.unlinked_header is null then (
          select sum(round(100*a.amount))::bigint from public.clinicorp_payment_snapshot a
          where a.unit_id=src.unit_id and a.clinicorp_patient_id=b.patient
            and a.source_presence='present' and not a.cancelled and a.amount>0
            and a.raw->>'TreatmentId'=b.treatment
            and a.raw->>'ReceiverBusinessId'=src.business
            and coalesce(a.raw->>'CancelInstallment','')<>'X'
            and a.raw->>'PaymentHeaderId' ~ '^[1-9][0-9]*$'
            and a.raw->>'CheckOutDate' ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}'
        ) else (
          select sum(round(100*a.amount))::bigint from public.clinicorp_payment_snapshot a
          where a.unit_id=src.unit_id and a.clinicorp_patient_id=b.patient
            and a.source_presence='present' and not a.cancelled and a.amount>0
            and a.raw->>'PaymentHeaderId'=b.unlinked_header
            and a.raw->>'ReceiverBusinessId'=src.business
            and coalesce(a.raw->>'CancelInstallment','')<>'X'
            and a.raw->>'PaymentHeaderId' ~ '^[1-9][0-9]*$'
            and a.raw->>'CheckOutDate' ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}'
        ) end cents
      ) d on true
    )
    update private.checkout_estimates e set checkout_cents=t.cents,revision=revision+1,
      stage=case when e.stage='closed' then e.stage
        when t.cents>=e.amount_cents or e.checkout_cents>=e.amount_cents then 'review'
        when e.report_on is not null and t.cents=0 and not exists(select 1 from private.checkout_events x
          where x.estimate_id=e.id and x.field='stage') then 'review' else e.stage end
      from totals t where t.id=e.id and t.cents<>e.checkout_cents;
  end if;
  perform private.refresh_checkout_signals(src.unit_id,p_start,src.refreshed_at);
  insert into private.checkout_windows(unit_id,period,checked_at) values(src.unit_id,p_start,now())
    on conflict(unit_id,period) do update set checked_at=excluded.checked_at;
  update private.checkout_sources set refreshed_at=now(),request_id=null,lease_until=null,last_error=false,retry_at=null
    where unit_id=src.unit_id;
  return received;
end;
$function$;
