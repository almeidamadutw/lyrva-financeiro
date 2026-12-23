-- Keep the existing revision checks, grants and close path.
-- Only the proposal contact records the selected channel.
set local lock_timeout='3s';

create or replace function private.ra_save(p_id text,p_revision integer,p_change jsonb) returns text
language plpgsql security definer set search_path='' set lock_timeout='4s' as $$
declare
  a private.ra_records; actor_id uuid:=auth.uid(); act text:=p_change->>'action';
  today date:=(now() at time zone 'America/Sao_Paulo')::date; msg text:=btrim(coalesce(p_change->>'note',''));
  chosen text[]; original_id text; v_day date; promised_day date; v_offer numeric; total numeric:=0;
  info record; existing private.ra_parts; part jsonb; n int:=0; v_amount numeric; v_due date; v_title text;
  contact_channel text := 'call';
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
      -- Older clients did not send a channel. An explicit null/unknown value is invalid.
      if p_change ? 'channel' then
        contact_channel := p_change->>'channel';
        if contact_channel is null or contact_channel not in ('call','whatsapp','email','in_person') then
          raise exception 'Selecione o canal do contato.' using errcode='22023';
        end if;
      end if;
      perform public.register_collection_interaction(cases[1],'negotiation',msg,null,contact_channel);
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
