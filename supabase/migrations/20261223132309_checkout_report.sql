-- A report can include a legacy partial payment with a real header and no treatment ID.
-- Never assign it the ID or observation of a different estimate for the same person.
set local lock_timeout='3s';
alter table private.checkout_estimates
  add column if not exists report_on date,
  add column if not exists posted_on date,
  add column if not exists paid_on date,
  add column if not exists unlinked_header text,
  alter column treatment drop not null, alter column plan drop not null;
do $$
begin
  if not exists(select 1 from pg_constraint where conrelid='private.checkout_estimates'::regclass
      and conname='checkout_estimate_or_report') then
    alter table private.checkout_estimates add constraint checkout_estimate_or_report check (
      (unlinked_header is null and treatment is not null and plan is not null)
      or (unlinked_header is not null and treatment is null and plan is null
        and report_on is not null and posted_on is not null and paid_on is not null and notes is null));
  end if;
end;
$$;
create unique index if not exists checkout_unlinked_header on private.checkout_estimates(unit_id,patient,unlinked_header)
  where unlinked_header is not null;

-- Server-side, all-or-nothing reconciliation of a verified Clinicorp export.
-- Rows use ephemeral name digests, never names in migration history. The two dates, unit,
-- unique patient, full treatment (or explicit partial header) and money must also agree.
create or replace function private.import_checkout_report(p_unit text,p_day date,p_salt text,p_entries jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  unit bigint; business_id text; rec record; hit record; candidate private.checkout_estimates;
  targets uuid[]:='{}'; linked integer:=0; legacy integer:=0; written integer:=0;
begin
  if p_day is null or p_day>(now() at time zone 'America/Sao_Paulo')::date or
     p_salt is null or p_salt !~ '^[0-9a-f]{20,64}$' or jsonb_typeof(p_entries) is distinct from 'array'
     or jsonb_array_length(p_entries) not between 1 and 500 then
    raise invalid_parameter_value using message='Relatório inválido.';
  end if;
  select s.unit_id,s.business into strict unit,business_id from private.checkout_sources s
    join public.units u on u.id=s.unit_id where u.code=p_unit and u.is_active and s.enabled for update of s;
  for rec in select x.* from jsonb_to_recordset(p_entries) x(posted date,paid date,full_key text,short_key text)
  loop
    if rec.posted is null or rec.paid is null or rec.posted>p_day or rec.paid>p_day
        or coalesce(rec.full_key,'') !~ '^[a-f0-9]{64}$' or coalesce(rec.short_key,'') !~ '^[a-f0-9]{64}$' then
      raise invalid_parameter_value using message='Linha incompleta.';
    end if;
    select min(a.clinicorp_patient_id) patient,count(distinct a.clinicorp_patient_id) patients,
      min(a.patient_name) patient_name,min(a.raw->>'TreatmentId') treatment,
      count(distinct a.raw->>'TreatmentId') treatments,
      count(distinct a.raw->>'PaymentHeaderId') headers,min(a.raw->>'PaymentHeaderId') header,
      sum(round(a.amount*100))::bigint cents,
      min(round((a.raw->>'TotalPostAmount')::numeric*100))::bigint total,
      count(distinct round((a.raw->>'TotalPostAmount')::numeric*100)) totals,
      max(((a.raw->>'CheckOutDate')::timestamptz at time zone 'America/Sao_Paulo')::date) last_day,
      bool_or(a.raw->'PaymentHeader'->>'IsPartialPayment'='X'
        and a.raw->'PaymentHeader'->>'PartialPayment'='X'
        and a.raw->'PaymentHeader'->>'PartialPaymentHeaderId'=a.raw->>'PaymentHeaderId') flagged
    into hit from public.clinicorp_payment_snapshot a
    where a.unit_id=unit and a.posting_day=rec.posted and a.source_presence='present'
      and not a.cancelled and a.amount>0 and coalesce(a.raw->>'CancelInstallment','')<>'X'
      and a.raw->>'ReceiverBusinessId'=business_id and a.raw->>'PaymentHeaderId' ~ '^[1-9][0-9]*$'
      and a.raw->>'CheckOutDate' ~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}'
      and encode(sha256(convert_to(p_salt||regexp_replace(pg_catalog.normalize(lower(a.patient_name),'NFD'),'[^a-z0-9]','','g'),'UTF8')),'hex')
        in(rec.full_key,rec.short_key);
    if hit.patients<>1 or hit.treatments>1 or hit.totals<>1 or hit.cents>=hit.total
       or hit.last_day is distinct from rec.paid then
      raise invalid_parameter_value using message='Não há um lançamento parcial inequívoco para a linha.';
    end if;
    if hit.treatments=1 then
      select * into strict candidate from private.checkout_estimates e
      where e.unit_id=unit and e.patient=hit.patient and e.treatment=hit.treatment and e.active
        and e.approved_on=rec.posted and e.amount_cents=hit.total and e.checkout_cents=hit.cents for update;
      linked:=linked+1;
    elsif hit.headers=1 and hit.flagged is true then
      insert into private.checkout_estimates(unit_id,patient,patient_name,approved_on,amount_cents,checkout_cents,
        report_on,posted_on,paid_on,unlinked_header,stage)
      values(unit,hit.patient,hit.patient_name,rec.posted,hit.total,hit.cents,p_day,rec.posted,rec.paid,hit.header,'open')
      on conflict(unit_id,patient,unlinked_header) where unlinked_header is not null do nothing;
      if found then written:=written+1; end if;
      select * into strict candidate from private.checkout_estimates e
        where e.unit_id=unit and e.patient=hit.patient and e.unlinked_header=hit.header and e.active
          and e.amount_cents=hit.total and e.checkout_cents=hit.cents for update;
      legacy:=legacy+1;
    else
      raise invalid_parameter_value using message='Lançamento sem confirmação de pagamento parcial.';
    end if;
    if candidate.id=any(targets) then raise invalid_parameter_value using message='Lançamento duplicado no relatório.'; end if;
    targets:=array_append(targets,candidate.id);
    if candidate.report_on is null or candidate.report_on<p_day then
      update private.checkout_estimates e set report_on=p_day,posted_on=rec.posted,paid_on=rec.paid,
        stage=case when exists(select 1 from private.checkout_events v where v.estimate_id=e.id and v.field='stage')
          then e.stage else 'open' end,revision=revision+1 where e.id=candidate.id;
      written:=written+1;
    end if;
  end loop;
  return jsonb_build_object('linked',linked,'legacy',legacy,'written',written);
end;
$$;
revoke all on function private.import_checkout_report(text,date,text,jsonb) from public,anon,authenticated,service_role;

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
        stage=case when e.amount_cents<>excluded.amount_cents or not e.active then 'review' else e.stage end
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
    stage=case when t.cents>=e.amount_cents or e.checkout_cents>=e.amount_cents then 'review' else e.stage end
    from totals t where t.id=e.id and t.cents<>e.checkout_cents;
  insert into private.checkout_windows(unit_id,period,checked_at) values(src.unit_id,p_start,now())
    on conflict(unit_id,period) do update set checked_at=excluded.checked_at;
  update private.checkout_sources set refreshed_at=now(),request_id=null,lease_until=null,last_error=false,retry_at=null
    where unit_id=src.unit_id;
  return received;
end;
$$;
