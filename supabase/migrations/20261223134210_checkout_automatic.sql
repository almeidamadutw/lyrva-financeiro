-- Detect partial checkouts independently of receipt, reminder and settlement status.
set local lock_timeout='3s';
alter table private.checkout_estimates add column if not exists auto_source text
  check (auto_source in ('explicit','partial'));

create or replace function private.checkout_day(value text) returns date
language plpgsql immutable security invoker set search_path='' as $$
begin
  if value ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}$' then return value::date; end if;
  if value ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$' then
    return (value::timestamptz at time zone 'America/Sao_Paulo')::date;
  end if;
  return null;
exception when invalid_datetime_format or datetime_field_overflow or invalid_time_zone_displacement_value then return null;
end;
$$;

-- Return no row when identifying evidence is missing, contradictory or still being loaded.
-- Called only for incomplete checkouts. Reconcile once per header, then per treatment.
create or replace function private.checkout_signal(e private.checkout_estimates, p_business text)
returns table(method text,first_post date,last_checkout date)
language sql stable security invoker set search_path='' as $$
  with lines as materialized (
    select a.posting_day, a.raw->>'PaymentHeaderId' header, a.raw->>'ReceiverBusinessId' business,
      private.checkout_day(a.raw->>'CheckOutDate') checkout_day,
      round(100*a.amount)::bigint amount,
      case when a.raw->>'TotalPostAmount' ~ '^[0-9]{1,13}([.][0-9]+)?$'
        then round(100*(a.raw->>'TotalPostAmount')::numeric)::bigint end as plan_total,
      a.raw ? 'TotalPostAmount' has_total,
      a.raw->'PaymentHeader'->>'IsPartialPayment'='X'
        and a.raw->'PaymentHeader'->>'PartialPayment'='X'
        and a.raw->'PaymentHeader'->>'PartialPaymentHeaderId'=a.raw->>'PaymentHeaderId' as flagged,
      a.raw->'PaymentHeader' ? 'IsPartialPayment' as has_flag,
      a.raw->>'InstallmentsCount'='1' and a.payment_form not ilike '%boleto%'
        and coalesce(a.raw->>'Type','') not ilike '%boleto%'
        and not (a.raw ?| array['BoletoId','BoletoDigitalLine','NewInstallmentNumber','OriginalAmount',
          'OriginalDueDate','InstallmentPaid','TotalAmount','InstallmentNumberDisplay']) as single_entry,
      d.last_success_at is not null and d.phase='fetch' and d.status='done'
        and d.last_success_at>=a.source_presence_checked_at as complete_day,
      coalesce(a.raw->>'CancelInstallment','')<>'X' as current_entry
    from public.clinicorp_payment_snapshot a
    left join private.clinicorp_sync_days d on d.unit_id=a.unit_id and d.posting_day=a.posting_day
    where a.unit_id=e.unit_id and a.clinicorp_patient_id=e.patient
      and a.source_presence='present' and not a.cancelled and a.amount>0
      and ((e.treatment is not null and a.raw->>'TreatmentId'=e.treatment)
        or (e.unlinked_header is not null and a.raw->>'PaymentHeaderId'=e.unlinked_header))
  ), headers as (
    select header, min(posting_day) posted, max(checkout_day) last_day, sum(amount) booked,
      bool_or(flagged is true) is_partial, count(*)=1 and bool_and(single_entry is true and has_flag is not true) simple,
      bool_and(complete_day is true and current_entry and business is not distinct from p_business
        and posting_day is not distinct from e.approved_on and checkout_day is not null
        and checkout_day between posting_day and (now() at time zone 'America/Sao_Paulo')::date
        and coalesce(header,'') ~ '^[1-9][0-9]*$' and amount>0
        and (not has_total or plan_total is not distinct from e.amount_cents)) as valid,
      bool_or(plan_total=e.amount_cents) as agrees
    from lines group by header
  )
  select case when bool_and(h.is_partial) then 'explicit' else 'partial' end,
    min(h.posted),max(h.last_day)
  from headers h
  having e.active and e.checkout_cents>0 and e.checkout_cents<e.amount_cents
    and sum(h.booked)=e.checkout_cents and bool_and(h.valid and h.agrees is true)
    and (bool_and(h.is_partial) or (e.treatment is not null and bool_and(h.simple)))
    and not exists(
      select 1 from public.clinicorp_payment_snapshot x
      where x.unit_id=e.unit_id and x.posting_day=e.approved_on and x.clinicorp_patient_id=e.patient
        and (x.raw->>'TreatmentId'=e.treatment or x.raw->>'PaymentHeaderId' in (select header from headers))
        and (x.source_presence is distinct from 'present' or x.cancelled or x.amount<=0
          or x.raw->>'CancelInstallment'='X' or x.raw->>'TreatmentId' is distinct from e.treatment)
    )
$$;
revoke all on function private.checkout_signal(private.checkout_estimates,text),private.checkout_day(text)
  from public,anon,authenticated,service_role;

-- Some older, explicitly partial payments do not identify a treatment. Keep their
-- own header and dates even if an operator later changes their status.
alter table private.checkout_estimates
  drop constraint if exists checkout_estimate_or_report,
  add constraint checkout_estimate_or_report check (
    (unlinked_header is null and treatment is not null and plan is not null)
    or (unlinked_header is not null and unlinked_header ~ '^[1-9][0-9]*$'
      and treatment is null and plan is null and posted_on is not null and paid_on is not null and notes is null));

create or replace function private.capture_checkout_headers(p_unit bigint,p_start date,p_business text)
returns void language plpgsql security invoker set search_path='' as $$
declare item private.checkout_estimates; v_cutoff date;
begin
  select max(report_on) into v_cutoff from private.checkout_estimates where unit_id=p_unit;
  item.active:=true;
  item.unit_id:=p_unit;
  for item.patient,item.unlinked_header,item.patient_name,item.approved_on,item.checkout_cents,item.amount_cents in
    select a.clinicorp_patient_id,a.raw->>'PaymentHeaderId',min(a.patient_name),min(a.posting_day),
      sum(round(100*a.amount)),max(case when a.raw->>'TotalPostAmount' ~ '^[0-9]{1,13}([.][0-9]+)?$'
        then round(100*(a.raw->>'TotalPostAmount')::numeric) end)
    from public.clinicorp_payment_snapshot a
    where a.unit_id=p_unit and a.posting_day>=p_start and a.posting_day<p_start+interval '1 month'
      and a.source_presence='present' and not a.cancelled and a.amount>0
      and a.raw->>'TreatmentId' is null and a.raw->>'ReceiverBusinessId'=p_business
      and a.clinicorp_patient_id ~ '^[1-9][0-9]{0,31}$' and a.raw->>'PaymentHeaderId' ~ '^[1-9][0-9]{0,31}$'
    group by a.clinicorp_patient_id,a.raw->>'PaymentHeaderId'
    having bool_or(a.raw->'PaymentHeader'->>'IsPartialPayment'='X'
      and a.raw->'PaymentHeader'->>'PartialPayment'='X'
      and a.raw->'PaymentHeader'->>'PartialPaymentHeaderId'=a.raw->>'PaymentHeaderId')
  loop
    if item.checkout_cents<item.amount_cents and nullif(trim(item.patient_name),'') is not null then
      insert into private.checkout_estimates(unit_id,patient,unlinked_header,patient_name,approved_on,amount_cents,
        checkout_cents,posted_on,paid_on,stage,auto_source)
      select p_unit,item.patient,item.unlinked_header,item.patient_name,item.approved_on,item.amount_cents,
        item.checkout_cents,v.first_post,v.last_checkout,'open',v.method
      from private.checkout_signal(item,p_business) v
      where v.method='explicit' and (v_cutoff is null or v.last_checkout>=v_cutoff)
      on conflict (unit_id,patient,unlinked_header) where unlinked_header is not null do nothing;
    end if;
  end loop;
  -- Retain the historical record but avoid two visible rows when a header gains a treatment.
  update private.checkout_estimates e set active=false,revision=revision+1
    where e.unit_id=p_unit and e.active and e.unlinked_header is not null and exists (
      select 1 from public.clinicorp_payment_snapshot a join private.checkout_estimates t
        on t.unit_id=a.unit_id and t.patient=a.clinicorp_patient_id and t.treatment=a.raw->>'TreatmentId' and t.active
      where a.unit_id=p_unit and a.clinicorp_patient_id=e.patient and a.raw->>'PaymentHeaderId'=e.unlinked_header
        and a.source_presence='present' and not a.cancelled and a.amount>0
        and a.raw->>'ReceiverBusinessId'=p_business and coalesce(a.raw->>'CancelInstallment','')<>'X'
    );
end;
$$;
revoke all on function private.capture_checkout_headers(bigint,date,text) from public,anon,authenticated,service_role;

-- A completed report is a reference for the dates already reviewed in that unit.
-- Never promote older differences absent from that list as new activity. No hard-coded dates or units.
create or replace function private.refresh_checkout_signals(p_unit bigint,p_from date,p_since timestamptz)
returns integer language plpgsql security invoker set search_path='' as $$
declare v_cutoff date; v_business text; updated integer;
begin
  select business into strict v_business from private.checkout_sources where unit_id=p_unit;
  select max(report_on) into v_cutoff from private.checkout_estimates where unit_id=p_unit;
  -- Never override an operator's decision, even if another payment arrives.
  -- Include newly completed financial days so mid-import rows can be classified on a later run.
  with relevant as materialized (
    select e as item from private.checkout_estimates e
    where e.unit_id=p_unit and e.active and e.report_on is null
      and (e.auto_source is not null or (e.stage='review' and e.checkout_cents>0 and e.checkout_cents<e.amount_cents
        and (p_since is null or (e.approved_on>=p_from and e.approved_on<p_from+interval '1 month') or e.approved_on>=((now() at time zone 'America/Sao_Paulo')::date-1)
          or exists(select 1 from private.clinicorp_sync_days d where d.unit_id=e.unit_id
             and d.posting_day=e.approved_on and d.last_success_at>=p_since-interval '2 minutes'))))
      and not exists(select 1 from private.checkout_events x where x.estimate_id=e.id and x.field='stage')
  ), decisions as materialized (
    select (r.item).id id,(r.item).revision revision,a.method,
      coalesce(a.first_post,case when (r.item).unlinked_header is not null then (r.item).posted_on end) first_post,
      coalesce(a.last_checkout,case when (r.item).unlinked_header is not null then (r.item).paid_on end) last_checkout
    from relevant r left join lateral private.checkout_signal(r.item,v_business) a
      on (v_cutoff is null or a.last_checkout>=v_cutoff)
      and not exists(select 1 from private.checkout_estimates x where x.unit_id=p_unit and x.patient=(r.item).patient
          and x.treatment=(r.item).treatment and x.id<>(r.item).id)
  )
  update private.checkout_estimates c set
    stage=case when d.method is not null then 'open' else 'review' end,
    auto_source=d.method,posted_on=d.first_post,paid_on=d.last_checkout,revision=c.revision+1
  from decisions d where c.id=d.id and c.revision=d.revision and
    (c.stage,c.auto_source,c.posted_on,c.paid_on) is distinct from
    (case when d.method is null then 'review' else 'open' end,d.method,d.first_post,d.last_checkout);
  get diagnostics updated=row_count;
  return updated;
end;
$$;
revoke all on function private.refresh_checkout_signals(bigint,date,timestamptz) from public,anon,authenticated,service_role;

create or replace function private.record_checkout_review(p_id uuid,p_revision integer,p_field text,p_value text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.checkout_estimates; prev text;
begin
  if p_value is null or p_field is null or not (
    (p_field='stage' and p_value in ('review','open','closed')) or
    (p_field='contract' and p_value in ('signed','pending','unknown'))
  ) then raise invalid_parameter_value using message='Marcação inválida.'; end if;
  select e.* into r from private.checkout_estimates e join private.checkout_units() u on u.id=e.unit_id
    where e.id=p_id and e.active and e.amount_cents>e.checkout_cents for update of e;
  if not found then raise insufficient_privilege using message='Checkout indisponível para conferência.'; end if;
  if r.revision is distinct from p_revision then raise serialization_failure using message='Atualize a lista antes de confirmar.'; end if;
  prev:=case p_field when 'stage' then r.stage else r.contract end;
  if prev<>p_value then
    update private.checkout_estimates set stage=case when p_field='stage' then p_value else stage end,
      contract=case when p_field='contract' then p_value else contract end,
      auto_source=case when p_field='stage' then null else auto_source end,
      posted_on=case when p_field='stage' and auto_source is not null and report_on is null and unlinked_header is null then null else posted_on end,
      paid_on=case when p_field='stage' and auto_source is not null and report_on is null and unlinked_header is null then null else paid_on end,
      revision=revision+1 where id=p_id;
    insert into private.checkout_events(estimate_id,revision,actor,field,old_value,new_value)
      values (p_id,r.revision+1,auth.uid(),p_field,prev,p_value);
  end if;
  return jsonb_build_object('ok',true);
end;
$$;
create or replace function private.get_checkout_review(p_unit_code text, p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare metadata jsonb; ids bigint[];
begin
  select jsonb_agg(jsonb_build_object('code',u.code,'name',u.name,'since',w.since,
    'updated_at',w.current_check,'last_error',coalesce(s.last_error or not s.enabled,true)) order by u.code),array_agg(u.id)
    into metadata,ids
  from private.checkout_units() u left join private.checkout_sources s on s.unit_id=u.id
  left join lateral (
    select min(period) filter (where period=(date_trunc('month',now() at time zone 'America/Sao_Paulo')-idx*interval '1 month')::date) since, max(checked_at) filter(where period=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date) current_check
    from (select period,checked_at,row_number() over(order by period desc)-1 as idx
          from private.checkout_windows where unit_id=u.id) ordered_windows
  ) w on true
  where p_unit_code is null or u.code=p_unit_code;
  if ids is null then raise insufficient_privilege using message='Sem acesso aos checkouts da unidade.'; end if;
  return (with queue as materialized (
    select e.id,e.approved_on from private.checkout_estimates e where e.unit_id=any(ids)
      and e.active and e.amount_cents>e.checkout_cents
  ), page as (
    select id from queue order by approved_on desc,id limit 250 offset greatest(0,p_offset)
  )
  select jsonb_build_object('units',metadata,'total',(select count(*) from queue),'items',coalesce((
    select jsonb_agg(jsonb_build_object('id',e.id,'unit_code',u.code,'unit_name',u.name,'patient_name',e.patient_name,
      'approved_on',e.approved_on,'treatment_id',coalesce(e.treatment,e.unlinked_header),
      'auto_source',case when e.report_on is null and e.stage='open' then e.auto_source end,
      'estimate_found',e.unlinked_header is null,'report_on',e.report_on,'posted_on',e.posted_on,'paid_on',e.paid_on,
      'amount_cents',e.amount_cents,'checkout_cents',e.checkout_cents,
      'notes',e.notes,'contract',e.contract,'nezva_signed',d.signed,'nezva_at',d.marked_at,'stage',e.stage,'revision',e.revision)
      order by e.approved_on desc,e.id)
    from page join private.checkout_estimates e using(id) join public.units u on u.id=e.unit_id
    left join private.checkout_contracts d on d.unit_id=e.unit_id and d.patient=e.patient
  ),'[]'::jsonb)));
end;
$$;

create or replace function private.apply_checkout_window(p_token uuid,p_start date,p_rows jsonb,p_retry integer)
returns integer language plpgsql security definer set search_path='' as $$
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
  with changed as materialized (
    select distinct a.clinicorp_patient_id patient from public.clinicorp_payment_snapshot a
      where a.unit_id=src.unit_id and src.refreshed_at is not null and
        greatest(a.source_presence_checked_at,a.last_seen_at)>=src.refreshed_at-interval '2 minutes'
  ), budgets as materialized (
    select e.id,e.patient,e.treatment,e.unlinked_header from private.checkout_estimates e
    where e.unit_id=src.unit_id and e.active and (e.approved_on between p_start and next_month-1 or
      e.patient in (select patient from changed))
  ), totals as (
    select b.id,coalesce(d.cents,0) cents from budgets b
    left join lateral (
      select sum(round(100*a.amount))::bigint cents from public.clinicorp_payment_snapshot a
      where a.unit_id=src.unit_id and a.clinicorp_patient_id=b.patient
        and a.source_presence='present' and not a.cancelled and a.amount>0
        and ((b.unlinked_header is null and a.raw->>'TreatmentId'=b.treatment)
          or (b.unlinked_header is not null and a.raw->>'PaymentHeaderId'=b.unlinked_header))
        and a.raw->>'ReceiverBusinessId'=src.business
        and coalesce(a.raw->>'CancelInstallment','')<>'X'
        and a.raw->>'PaymentHeaderId' ~ '^[1-9][0-9]*$'
        and a.raw->>'CheckOutDate' ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}'
    ) d on true
  )
  update private.checkout_estimates e set checkout_cents=t.cents,revision=revision+1,
    stage=case when e.stage='closed' then e.stage
      when t.cents>=e.amount_cents or e.checkout_cents>=e.amount_cents then 'review'
      when e.report_on is not null and t.cents=0 and not exists(select 1 from private.checkout_events x
        where x.estimate_id=e.id and x.field='stage') then 'review' else e.stage end
    from totals t where t.id=e.id and t.cents<>e.checkout_cents;
  perform private.refresh_checkout_signals(src.unit_id,p_start,src.refreshed_at);
  insert into private.checkout_windows(unit_id,period,checked_at) values(src.unit_id,p_start,now())
    on conflict(unit_id,period) do update set checked_at=excluded.checked_at;
  update private.checkout_sources set refreshed_at=now(),request_id=null,lease_until=null,last_error=false,retry_at=null
    where unit_id=src.unit_id;
  return received;
end;
$$;
