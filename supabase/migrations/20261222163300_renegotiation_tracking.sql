set local lock_timeout = '3s';
-- A proposal is separate from both contractual debt and cash actually received.
create table if not exists private.ra_records (
  id text primary key, unit_id bigint not null references public.units(id),
  patient_key text not null, patient_name text not null, phase text not null
    check(phase in ('negotiating','closed','review','dismissed')),
  day date not null check(day >= date '2026-01-01'), promised date, author_id uuid,
  origin_ids text[] not null default '{}', suggested_ids text[] not null default '{}',
  original numeric(14,2) not null default 0, offered numeric(14,2), reason text,
  closed_xid xid8, revision integer not null default 0, unique(id,unit_id),
  check(phase<>'closed' or (offered is not null and offered>0 and promised is not null and promised>=day and cardinality(origin_ids)>0))
);
create index if not exists ra_records_scope on private.ra_records(unit_id,patient_key,phase);
create table if not exists private.ra_parts (
  agreement text not null, unit_id bigint not null, seq int not null check(seq between 1 and 120),
  title text, due date not null, amount numeric(14,2) not null check(amount>0), manual_day date,
  primary key(agreement,seq), foreign key(agreement,unit_id) references private.ra_records(id,unit_id)
);
-- One lock across both the overdue and replacement titles. A rescheduled title
-- with the same external ID is reserved once within the same agreement.
create table if not exists private.ra_claims(
  unit_id bigint not null, title text not null, agreement text not null,
  primary key(unit_id,title), foreign key(agreement,unit_id) references private.ra_records(id,unit_id)
);
create index if not exists ra_claims_agreement on private.ra_claims(agreement);
create table if not exists private.ra_events(
  agreement text not null references private.ra_records(id), happened timestamptz not null default clock_timestamp(),
  actor uuid, action text not null, note text not null, details jsonb not null default '{}'
);
create index if not exists ra_events_history on private.ra_events(agreement,happened);
alter table private.ra_records enable row level security;
alter table private.ra_parts enable row level security;
alter table private.ra_claims enable row level security;
alter table private.ra_events enable row level security;
revoke all on private.ra_records,private.ra_parts,private.ra_claims,private.ra_events from public,anon,authenticated;

create or replace function private.ra_allowed(u bigint) returns boolean
language sql stable set search_path='' as $$
  select private.has_unit_access(u) and exists (
    select 1 from public.profiles p where p.user_id=auth.uid() and p.is_active
      and p.role in ('membro','gestora','ceo') and p.operational_area is distinct from 'support')
$$;

-- Use the exact external ID, unit, patient and signed-off dates/amounts.
-- A phone call, a cancelled title or an unconfirmed receipt is never a payment.
create index if not exists clinicorp_ra_patient_titles on public.clinicorp_payment_snapshot(unit_id,clinicorp_patient_id,due_date)
  where payment_form ilike '%boleto%' and amount>0;
create or replace view private.ra_source as
select s.unit_id,s.clinicorp_patient_id as patient_key,s.clinicorp_payment_id as title,
  s.patient_name,s.amount,s.due_date as due, s.posting_day,
  private.fiscal_clinicorp_day(s.raw->>'OriginalDueDate') as prior_due,
  case when (s.raw->>'OriginalAmount') ~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
    then nullif((s.raw->>'OriginalAmount')::numeric,0) end as prior_amount,
  k.case_id, d.paid_day,
  case when s.cancelled or i.status in ('cancelled','refunded') or exists (
          select 1 from public.payments p where p.unit_id=s.unit_id and p.installment_id=i.id
           and p.source='clinicorp' and (p.reversed_at is not null or p.status in ('reversed','refunded','chargeback'))
        ) then 'cancelled'
    when s.source_presence is distinct from 'present' or s.source_presence_checked_at is null
      or s.source_presence_checked_at < (select seeded_at from private.clinicorp_sync_control where singleton)
      or (i.id is not null and (i.expected_amount<>s.amount or i.due_date<>s.due_date or pp.patient_unit_id is distinct from pu.id))
      then 'unknown'
    when s.payment_confirmed and d.paid_day is not null and d.paid_day <= (now() at time zone 'America/Sao_Paulo')::date
      and coalesce(upper(btrim(s.raw->>'ExternalStatus')),'') in ('','PAID')
      and (i.id is null or (i.status='paid' and i.clinicorp_source_state='paid' and i.confirmed_at is not null and i.paid_amount>0))
      then 'paid'
    when not s.payment_confirmed and not s.payment_received
      and coalesce(upper(btrim(s.raw->>'ExternalStatus')),'') not in ('PAID','CANCELLED','CANCELED','REFUNDED')
      and (i.id is null or (i.clinicorp_source_state='open' and i.status<>'paid' and coalesce(i.paid_amount,0)=0))
      then 'open' else 'unknown' end as state,
  coalesce(i.paid_amount,s.amount) as paid_amount
from public.clinicorp_payment_snapshot s
left join public.patient_units pu on pu.unit_id=s.unit_id and pu.clinicorp_patient_id=s.clinicorp_patient_id
left join public.installments i on i.unit_id=s.unit_id and i.clinicorp_installment_id=s.clinicorp_payment_id and i.source='clinicorp'
left join public.payment_plans pp on pp.id=i.payment_plan_id and pp.unit_id=i.unit_id and pp.source='clinicorp'
left join lateral (select c.id as case_id from public.collection_cases c where c.unit_id=s.unit_id
  and c.patient_unit_id=pu.id and c.installment_id=i.id and c.status not in ('closed','paid')
  order by c.id desc limit 1) k on true
cross join lateral (select coalesce(private.fiscal_clinicorp_day(s.raw->>'ReceivedDate'),
  private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate')) as paid_day) d
where s.payment_form ilike '%boleto%' and s.amount>0 and s.due_date is not null;
revoke all on private.ra_source from public,anon,authenticated;

create or replace function private.ra_row(a private.ra_records) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  parts jsonb := '[]'; collected numeric := 0; late int := 0; uncertain boolean := false;
  first_state text := a.phase;
begin
  if a.phase='closed' then
    with resolved as (
      select p.*,case when s.state='paid' and s.paid_day>=a.day and s.amount=p.amount and s.due=p.due
          then s.paid_day end as auto_day,
        s.paid_amount,
        (p.title is not null and (s.state is null or s.state in ('cancelled','unknown') or s.amount<>p.amount
          or s.due<>p.due or (s.state='paid' and s.paid_day<a.day))) as conflict
      from private.ra_parts p left join private.ra_source s on s.unit_id=p.unit_id and s.title=p.title and s.patient_key=a.patient_key
      where p.agreement=a.id
    ), effective as (
      select r.*,coalesce(auto_day,case when not conflict then manual_day end) as paid_day,
        case when seq=1 then a.promised else due end as deadline,
        (conflict or title is null) as check_link
      from resolved r
    ), summary as (
      select e.*,case when auto_day is not null then paid_amount when paid_day is not null then amount else 0 end as received,
        (paid_day is null and deadline<today and not conflict) as overdue from effective e
    )
    select jsonb_agg(jsonb_build_object('id',title,'number',seq,'due',due,'amount',amount,
        'paidDay',paid_day,'received',received,'manual',manual_day is not null and auto_day is null,
        'overdue',overdue,'review',check_link) order by seq),
      sum(received), count(*) filter(where overdue), bool_or(check_link),
      max(case when paid_day is not null then 'paid' when overdue then 'unpaid' else 'waiting' end) filter(where seq=1)
      into parts,collected,late,uncertain,first_state from summary;
  end if;
  return (select jsonb_build_object('id',a.id,'revision',a.revision,'patient',a.patient_name,'patientKey',a.patient_key,
    'unit',u.name,'unitCode',u.code,'responsible',p.full_name,'day',a.day,'promised',a.promised,
    'original',a.original,'count',cardinality(a.origin_ids),'offered',a.offered,'received',collected,
    'status',first_state,'late',late,'review',uncertain or a.phase='review','reason',a.reason,
    'parts',parts,'canEdit',private.current_user_can_manage_collections(a.unit_id))
    from public.units u left join public.profiles p on p.user_id=a.author_id where u.id=a.unit_id);
end;
$$;

create or replace function private.ra_list(p_unit_code text) returns jsonb
language plpgsql stable security definer set search_path='' set statement_timeout='12s' as $$
declare ids bigint[];
begin
  select array_agg(id) into ids from public.units where private.ra_allowed(id) and (p_unit_code is null or code=p_unit_code);
  if ids is null then raise exception 'Sem acesso à unidade.' using errcode='42501'; end if;
  return jsonb_build_object('today',(now() at time zone 'America/Sao_Paulo')::date,'rows',
    (select coalesce(jsonb_agg(private.ra_row(a) order by a.day desc,a.id),'[]') from private.ra_records a
     where a.unit_id=any(ids) and a.phase<>'dismissed' and a.day>=date '2026-01-01'
     and (a.phase<>'negotiating' or exists(select from public.collection_cases c where 'c:'||c.id=a.id
       and c.unit_id=a.unit_id and c.status='negotiating'
       and (select e.outcome from public.collection_interactions e where e.collection_case_id=c.id and e.unit_id=c.unit_id
          and e.outcome<>'note' order by e.occurred_at desc,e.id desc limit 1)='negotiation'))));
end;
$$;

-- Unopened cases are projected for the form only, without persisting a contact.
create or replace function private.ra_load(key text) returns private.ra_records
language plpgsql stable set search_path='' as $$
declare a private.ra_records;
begin
  if key ~ '^c:[0-9]+$' then
    select r.* into a from private.ra_records r join private.ra_claims l on l.agreement=r.id and l.unit_id=r.unit_id
    join public.installments i on i.unit_id=l.unit_id and i.clinicorp_installment_id=l.title
    join public.collection_cases c on c.unit_id=i.unit_id and c.installment_id=i.id
    join public.patient_units pu on pu.id=c.patient_unit_id and pu.unit_id=c.unit_id and pu.clinicorp_patient_id=r.patient_key
    where c.id=substring(key from 3)::bigint and r.phase='closed';
  end if;
  if a.id is null then
    select * into a from private.ra_records where id=key and phase<>'dismissed';
  end if;
  if a.id is null and key ~ '^c:[0-9]+$' then
    select c.unit_id,pu.clinicorp_patient_id,p.full_name,array[i.clinicorp_installment_id],i.expected_amount-i.paid_amount
      into a.unit_id,a.patient_key,a.patient_name,a.origin_ids,a.original
    from public.collection_cases c
    join public.patient_units pu on pu.id=c.patient_unit_id and pu.unit_id=c.unit_id
    join public.patients p on p.id=pu.patient_id
    join public.installments i on i.id=c.installment_id and i.unit_id=c.unit_id
    where c.id=substring(key from 3)::bigint and c.status not in ('closed','paid')
      and i.source='clinicorp' and i.clinicorp_installment_id is not null and pu.clinicorp_patient_id is not null;
    a.id:=key; a.revision:=0; a.day:=(now() at time zone 'America/Sao_Paulo')::date;
    a.phase:='negotiating'; a.suggested_ids:='{}';
  end if;
  if a.id is null and key ~ '^x:[0-9]+:[0-9a-f-]{36}:.+$' then
    select s.unit_id,s.clinicorp_patient_id,s.patient_name into a.unit_id,a.patient_key,a.patient_name
      from public.clinicorp_payment_snapshot s where s.unit_id=split_part(key,':',2)::bigint
      and s.clinicorp_patient_id=regexp_replace(key,'^x:[0-9]+:[0-9a-f-]{36}:','')
      and s.payment_form ilike '%boleto%' and s.amount>0 and s.patient_name is not null
      order by s.due_date desc limit 1;
    a.id:=key; a.revision:=0; a.day:=(now() at time zone 'America/Sao_Paulo')::date;
    a.phase:='review'; a.origin_ids:='{}'; a.original:=0; a.suggested_ids:='{}';
    a.reason:='Localizado pelo nome. Confira os documentos e a data efetiva antes de registrar o acordo.';
  end if;
  if a.unit_id is null or not private.ra_allowed(a.unit_id) then
    raise exception 'Caso indisponível para este acesso.' using errcode='42501';
  end if;
  return a;
end;
$$;

create or replace function private.ra_detail(p_id text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a private.ra_records := private.ra_load(p_id); chosen jsonb; options jsonb; history jsonb;
begin
  with src as materialized (
    select s.*,l.agreement is not null as blocked from private.ra_source s
    left join private.ra_claims l on l.unit_id=s.unit_id and l.title=s.title
    where s.unit_id=a.unit_id and s.patient_key=a.patient_key
  ), items as (
    select title,due,amount,case_id,blocked,paid_day,state,title=any(a.suggested_ids) suggested from src
    union all
    select 'prior:'||title,prior_due,coalesce(prior_amount,amount),null,blocked,null,'unknown',false
      from src where prior_due<due and (a.phase='review' or ('prior:'||title)=any(a.origin_ids))
  ), formatted as (
    select title,due,suggested,jsonb_build_object('id',title,'due',due,'amount',amount,'caseId',case_id,
      'blocked',blocked,'paidDay',case when state='paid' then paid_day end,'state',state,'suggested',suggested) as item from items
  )
  select coalesce(jsonb_agg(item order by due,title) filter(where title=any(a.origin_ids)),'[]'),
    coalesce(jsonb_agg(item order by suggested desc,due,title),'[]') into chosen,options from formatted;
  select coalesce(jsonb_agg(jsonb_build_object('at',e.happened,'author',p.full_name,'note',e.note)
    order by e.happened desc),'[]') into history from private.ra_events e
    left join public.profiles p on p.user_id=e.actor where e.agreement=a.id;
  return jsonb_build_object('row',private.ra_row(a),'originals',chosen,'choices',options,
    'events',history,'today',(now() at time zone 'America/Sao_Paulo')::date);
end;
$$;

-- Legacy contacts are still entered on the queue. Prevent a caller from
-- bypassing the agreement and reusing a title through the previous RPC.
create or replace function private.ra_interaction() returns trigger
language plpgsql security definer set search_path='' as $$
declare v record; key text:='c:'||new.collection_case_id; claimed text;
begin
  if new.outcome not in ('negotiation','renegotiated') then return new; end if;
  select i.clinicorp_installment_id as title, pu.clinicorp_patient_id as patient_key,p.full_name,
    i.expected_amount-i.paid_amount as amount
  into v from public.collection_cases c join public.installments i on i.id=c.installment_id and i.unit_id=c.unit_id
    join public.patient_units pu on pu.id=c.patient_unit_id and pu.unit_id=c.unit_id join public.patients p on p.id=pu.patient_id
    where c.id=new.collection_case_id and c.unit_id=new.unit_id and i.source='clinicorp';
  if not found or v.title is null or v.patient_key is null then return new; end if;
  select agreement into claimed from private.ra_claims where unit_id=new.unit_id and title=v.title;
  if new.outcome='renegotiated' then
    if not exists(select from private.ra_records a where a.id=claimed and a.phase='closed'
      and v.title=any(a.origin_ids) and a.author_id=auth.uid() and a.patient_key=v.patient_key
      and a.closed_xid=pg_current_xact_id()) then
      raise exception 'Abra a ficha de renegociação e confira os boletos antes de concluir.' using errcode='22023';
    end if;
  elsif claimed is not null then
    raise exception 'Este boleto já pertence a uma renegociação.' using errcode='22023';
  else
    insert into private.ra_records(id,unit_id,patient_key,patient_name,phase,day,author_id,origin_ids,original,revision)
      values(key,new.unit_id,v.patient_key,v.full_name,'negotiating',(new.occurred_at at time zone 'America/Sao_Paulo')::date,
        new.performed_by,array[v.title],v.amount,1)
    on conflict(id) do update set day=excluded.day,author_id=excluded.author_id,revision=private.ra_records.revision+1,
      original=excluded.original where private.ra_records.phase='negotiating';
    if not found then raise exception 'Confira o acordo já registrado.' using errcode='40001'; end if;
    insert into private.ra_events(agreement,actor,action,note) values(key,new.performed_by,'contact',new.notes);
  end if;
  return new;
end;
$$;
drop trigger if exists ra_after_interaction on public.collection_interactions;
create trigger ra_after_interaction after insert on public.collection_interactions
  for each row when (new.outcome in ('negotiation','renegotiated')) execute function private.ra_interaction();

create or replace function private.ra_save(p_id text,p_revision integer,p_change jsonb) returns text
language plpgsql security definer set search_path='' set lock_timeout='4s' as $$
declare
  a private.ra_records; actor_id uuid:=auth.uid(); act text:=p_change->>'action';
  today date:=(now() at time zone 'America/Sao_Paulo')::date; msg text:=btrim(coalesce(p_change->>'note',''));
  chosen text[]; original_id text; v_day date; promised_day date; v_offer numeric; total numeric:=0;
  info record; existing private.ra_parts; part jsonb; n int:=0; v_amount numeric; v_due date; v_title text;
  previous_due date; cases bigint[]:='{}'; cid bigint; historical boolean; row_state jsonb;
begin
  if act is null or act not in ('contact','close','link','dismiss','manual','undo') or length(msg)>1000
    or p_id is null or length(p_id)>200 then raise exception 'Dados inválidos.' using errcode='22023'; end if;
  a:=private.ra_load(p_id);
  if not private.current_user_can_manage_collections(a.unit_id) then raise exception 'Sem permissão.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(a.unit_id::text||':'||a.patient_key,0));
  perform 1 from private.ra_records where id=p_id for update;
  a:=private.ra_load(p_id);
  if a.id is distinct from p_id then
    raise exception 'Este boleto já pertence a outro acordo.' using errcode='22023'; end if;
  if a.revision is distinct from p_revision then
    raise exception 'Este registro mudou. Reabra a ficha antes de salvar.' using errcode='40001'; end if;
  historical:=a.phase='review';
  if (historical and act not in ('close','dismiss')) or (a.phase='negotiating' and act not in ('contact','close'))
    or (a.phase='closed' and act not in ('manual','undo','link')) then
    raise exception 'Ação incompatível com esta etapa.' using errcode='22023'; end if;
  if (historical or act in ('contact','manual','undo')) and length(msg)<3 then
    raise exception 'Registre o motivo no histórico.' using errcode='22023'; end if;
  if act='dismiss' then
    if p_id like 'x:%' then raise exception 'Feche a ficha sem gravar.' using errcode='22023'; end if;
    update private.ra_records set phase='dismissed' where id=p_id;
    msg:='Indício descartado. '||msg;
  elsif act in ('manual','undo') then
    n:=(p_change->>'number')::integer;
    select * into existing from private.ra_parts where agreement=p_id and seq=n;
    if not found then raise exception 'Parcela inválida.' using errcode='22023'; end if;
    if act='manual' then
      v_day:=(p_change->>'day')::date;
      row_state:=private.ra_row(a)->'parts'->(n-1);
      if v_day is null or v_day not between a.day and today or existing.manual_day is not null
        or row_state->>'paidDay' is not null or (existing.title is not null and (row_state->>'review')::boolean) then
        raise exception 'Confira a data e a situação da parcela antes da baixa.' using errcode='22023'; end if;
      msg:=format('Baixa manual da %sª parcela em %s. %s',n,to_char(v_day,'DD/MM/YYYY'),msg);
    else
      if existing.manual_day is null then raise exception 'Sem baixa manual para desfazer.' using errcode='22023'; end if;
      msg:=format('Baixa manual desfeita na %sª parcela. %s',n,msg);
    end if;
    update private.ra_parts set manual_day=v_day where agreement=p_id and seq=n;
  elsif act in ('contact','close') then
    v_day:=(p_change->>'day')::date; v_offer:=(p_change->>'offered')::numeric;
    if v_day is null or v_day not between date '2026-01-01' and today or (not historical and v_day<>today)
      or (v_offer is not null and (v_offer<=0 or v_offer>9999999999.99 or v_offer<>round(v_offer,2))) then
      raise exception 'Confira a data do acordo e o valor da proposta.' using errcode='22023'; end if;
    select array_agg(distinct x order by x) into chosen from jsonb_array_elements_text(p_change->'originals') x;
    if coalesce(cardinality(chosen),0) not between 1 and 120 or cardinality(chosen)<>jsonb_array_length(p_change->'originals')
      or (not historical and not (a.origin_ids<@chosen)) or (act='contact' and cardinality(chosen)<>1) then
      raise exception 'Selecione os boletos vencidos deste atendimento.' using errcode='22023'; end if;
    foreach original_id in array chosen loop
      select s.*,case when original_id like 'prior:%' then s.prior_due else s.due end as origin_due,
        case when original_id like 'prior:%' then coalesce(s.prior_amount,s.amount) else s.amount end as origin_amount
        into info from private.ra_source s where s.unit_id=a.unit_id and s.patient_key=a.patient_key
          and s.title=regexp_replace(original_id,'^prior:','');
      if not found or info.origin_due is null or info.origin_due>=v_day
        or (original_id like 'prior:%' and (not historical or info.prior_due>=info.due))
        or (info.state='paid' and info.paid_day<v_day)
        or exists(select from private.ra_claims where unit_id=a.unit_id and title=info.title) then
        raise exception 'Boleto de origem inválido, já pago ou já renegociado.' using errcode='22023'; end if;
      if not historical then
        if info.case_id is null or info.state<>'open' or not private.is_clinicorp_case_verified(info.case_id,interval '5 minutes') then
          raise exception 'Confira os boletos novamente no Clinicorp.' using errcode='55000'; end if;
        cases:=array_append(cases,info.case_id);
      end if;
      if original_id like 'prior:%' and info.title=any(chosen) then
        raise exception 'Este boleto já consta na dívida original.' using errcode='22023'; end if;
      total:=total+info.origin_amount;
    end loop;
    if not historical and not (p_id=any(array(select 'c:'||x from unnest(cases) x))) then
      raise exception 'O caso mudou. Atualize a régua.' using errcode='22023'; end if;
    if act='contact' then
      perform public.register_collection_interaction(cases[1],'negotiation',msg,null,'call');
      update private.ra_records set offered=v_offer where id=p_id;
      return p_id;
    end if;
    promised_day:=(p_change->>'promised')::date;
    if promised_day is null or promised_day<v_day or v_offer is null then
      raise exception 'Informe o total e a data prometida do primeiro boleto.' using errcode='22023'; end if;
    insert into private.ra_records(id,unit_id,patient_key,patient_name,phase,day,promised,author_id,origin_ids,original,offered,closed_xid)
      values(p_id,a.unit_id,a.patient_key,a.patient_name,'closed',v_day,promised_day,
        case when historical then a.author_id else actor_id end,chosen,total,v_offer,pg_current_xact_id())
      on conflict(id) do update set phase='closed',closed_xid=pg_current_xact_id(),day=v_day,promised=promised_day,author_id=excluded.author_id,
        origin_ids=chosen,original=total,offered=v_offer,reason=null
      where private.ra_records.phase in ('negotiating','review') and private.ra_records.revision=p_revision;
    if not found then raise exception 'Acordo já atualizado.' using errcode='40001'; end if;
    insert into private.ra_claims(unit_id,title,agreement)
      select a.unit_id,regexp_replace(x,'^prior:',''),p_id from unnest(chosen) x;
    msg:=case when historical then 'Acordo histórico conferido. ' else 'Renegociação concluída. ' end||msg;
    total:=0;
  else
    v_offer:=a.offered; v_day:=a.day; chosen:=a.origin_ids;
  end if;

  if act in ('close','link') then
    if jsonb_typeof(p_change->'parts') is distinct from 'array' or jsonb_array_length(p_change->'parts') not between 1 and 120
      or (act='link' and jsonb_array_length(p_change->'parts')<>(select count(*) from private.ra_parts where agreement=p_id)) then
      raise exception 'Revise o cronograma.' using errcode='22023'; end if;
    for part in select value from jsonb_array_elements(p_change->'parts') loop
      n:=n+1; v_due:=(part->>'due')::date; v_amount:=(part->>'amount')::numeric; v_title:=nullif(part->>'id','');
      if v_amount is null or v_amount<=0 or v_amount>9999999999.99 or v_amount<>round(v_amount,2)
        or v_due is null or v_due<coalesce(previous_due,v_day) or (historical and v_title is null) then
        raise exception 'Data, valor ou vínculo da parcela inválido.' using errcode='22023'; end if;
      total:=total+v_amount; previous_due:=v_due;
      if act='link' then
        select * into existing from private.ra_parts where agreement=p_id and seq=n;
        if not found or existing.due<>v_due or existing.amount<>v_amount
          or (existing.title is not null and existing.title is distinct from v_title) then
          raise exception 'Não altere parcelas já registradas.' using errcode='22023'; end if;
        if existing.title is not distinct from v_title then continue; end if;
      end if;
      if v_title is not null then
        if not exists(select from private.ra_source s where s.unit_id=a.unit_id and s.patient_key=a.patient_key
            and s.title=v_title and s.due=v_due and s.amount=v_amount
            and (s.state='open' or (s.state='paid' and s.paid_day>=v_day))) then
          raise exception 'O novo boleto não confere com a unidade, paciente, data, valor ou situação.' using errcode='22023'; end if;
        if not (historical and ('prior:'||v_title)=any(chosen)) then
          insert into private.ra_claims(unit_id,title,agreement) values(a.unit_id,v_title,p_id);
        end if;
      end if;
      if act='close' then
        insert into private.ra_parts(agreement,unit_id,seq,title,due,amount) values(p_id,a.unit_id,n,v_title,v_due,v_amount);
      else
        update private.ra_parts set title=v_title where agreement=p_id and seq=n;
      end if;
    end loop;
    if total<>v_offer or exists(select from private.ra_parts where agreement=p_id and title is not null
        group by title having count(*)>1) then
      raise exception 'Total divergente ou boleto duplicado.' using errcode='22023'; end if;
    if act='close' then
      foreach cid in array cases loop
        perform public.register_collection_interaction(cid,'renegotiated',msg,null,'call');
      end loop;
      update private.ra_records set phase='dismissed',revision=revision+1 where id<>p_id and unit_id=a.unit_id
        and patient_key=a.patient_key and phase='negotiating' and origin_ids && chosen;
    end if;
  end if;
  update private.ra_records set revision=revision+1 where id=p_id;
  insert into private.ra_events(agreement,actor,action,note,details)
    values(p_id,actor_id,act,msg,p_change-'note');
  return p_id;
exception when unique_violation then
  raise exception 'Boleto já incluído em uma renegociação.' using errcode='22023';
end;
$$;

create or replace function public.get_renegotiations(p_unit_code text default null)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.ra_list(p_unit_code) $$;
create or replace function public.get_renegotiation(p_id text)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.ra_detail(p_id) $$;
create or replace function public.save_renegotiation(p_id text,p_revision int,p_change jsonb)
returns text language sql security invoker set search_path='' as $$ select private.ra_save(p_id,p_revision,p_change) $$;

revoke all on function private.ra_allowed(bigint),private.ra_row(private.ra_records),private.ra_load(text),
  private.ra_interaction(),private.ra_list(text),private.ra_detail(text),private.ra_save(text,integer,jsonb),
  public.get_renegotiations(text),public.get_renegotiation(text),public.save_renegotiation(text,integer,jsonb)
  from public,anon,authenticated;
grant execute on function private.ra_list(text),private.ra_detail(text),private.ra_save(text,integer,jsonb),
  public.get_renegotiations(text),public.get_renegotiation(text),public.save_renegotiation(text,integer,jsonb) to authenticated;


-- Lightweight alert list for the collection screen, without historical names.
create or replace function private.ra_alerts(p_unit_code text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare ids bigint[];
begin
  select array_agg(id) into ids from public.units where private.ra_allowed(id) and (p_unit_code is null or code=p_unit_code);
  if ids is null then raise exception 'Sem acesso à unidade.' using errcode='42501'; end if;
  return (with agreements as materialized (
    select a.id,a.unit_id,a.patient_key,(private.ra_row(a)->>'late')::int as late
    from private.ra_records a where a.unit_id=any(ids) and a.phase='closed'
  )
  select jsonb_build_object('late',coalesce((select sum(late) from agreements),0),
    'cases',coalesce((select jsonb_object_agg(c.id::text,jsonb_build_object('id',a.id,'late',a.late))
      from agreements a join private.ra_claims l on l.agreement=a.id and l.unit_id=a.unit_id
      join public.installments i on i.unit_id=l.unit_id and i.clinicorp_installment_id=l.title
      join public.collection_cases c on c.unit_id=i.unit_id and c.installment_id=i.id
      join public.patient_units pu on pu.id=c.patient_unit_id and pu.unit_id=c.unit_id and pu.clinicorp_patient_id=a.patient_key
      where c.status not in ('closed','paid')),'{}'::jsonb)));
end;
$$;
create or replace function public.get_renegotiation_alerts(p_unit_code text default null)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.ra_alerts(p_unit_code) $$;
revoke all on function private.ra_alerts(text),public.get_renegotiation_alerts(text) from public,anon,authenticated;
grant execute on function private.ra_alerts(text),public.get_renegotiation_alerts(text) to authenticated;

create or replace function private.ra_find(p_search text,p_unit_code text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare ids bigint[]; q text:=btrim(p_search);
begin
  select array_agg(id) into ids from public.units where private.ra_allowed(id) and (p_unit_code is null or code=p_unit_code);
  if ids is null then raise exception 'Sem acesso à unidade.' using errcode='42501'; end if;
  if q is null or length(q) not between 3 and 100 then raise exception 'Digite pelo menos três letras.' using errcode='22023'; end if;
  return (with matches as (
    select s.unit_id,s.clinicorp_patient_id,max(s.patient_name) as patient
      from public.clinicorp_payment_snapshot s
      where s.unit_id=any(ids) and s.payment_form ilike '%boleto%' and s.amount>0
        and nullif(s.clinicorp_patient_id,'') is not null and strpos(lower(s.patient_name),lower(q))>0
      group by 1,2 order by 3,1,2 limit 30
  )
  select coalesce(jsonb_agg(jsonb_build_object('id','x:'||m.unit_id||':'||gen_random_uuid()||':'||m.clinicorp_patient_id,
    'patient',m.patient,'unit',u.name,'count',(select count(*) from public.clinicorp_payment_snapshot s
      where s.unit_id=m.unit_id and s.clinicorp_patient_id=m.clinicorp_patient_id and s.payment_form ilike '%boleto%' and s.amount>0))
    order by m.patient,u.name),'[]') from matches m join public.units u on u.id=m.unit_id);
end;
$$;
create or replace function public.get_renegotiation_patients(p_search text,p_unit_code text default null)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.ra_find(p_search,p_unit_code) $$;
revoke all on function private.ra_find(text,text),public.get_renegotiation_patients(text,text) from public,anon,authenticated;
grant execute on function private.ra_find(text,text),public.get_renegotiation_patients(text,text) to authenticated;
