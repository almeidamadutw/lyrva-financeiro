-- Do not touch Clinicorp, the active collection queue, reminders or the ledger.
-- Admin-only import. Repeating it preserves reviews, dismissals and confirmed links.
create or replace function private.ra_import_history() returns integer
language plpgsql security invoker set search_path='' set statement_timeout='120s' as $body$
declare added int;
begin
with external_clues as materialized (
-- One-time review candidates from Clinicorp. Never count these as agreements
-- or payments. event_day is the date of a signal, not an acceptance date.
with bounds as (
  select date '2026-01-01' as start_day, (now() at time zone 'America/Sao_Paulo')::date as end_day
), bills as materialized (
  select s.unit_id, s.clinicorp_patient_id, s.clinicorp_payment_id as title, s.due_date, s.posting_day,
    s.source_presence, s.payment_received, s.payment_confirmed,
    private.clinicorp_posting_day(r."z_Inserted_Date") as issued,
    private.clinicorp_posting_day(r."z_LastChange_Date") as edited,
    private.fiscal_clinicorp_day(r."OriginalDueDate") as original,
    private.fiscal_clinicorp_day(r."ReceivedDate") as received,
    private.fiscal_clinicorp_day(r."ConfirmedDate") as confirmed,
    nullif(btrim(r."PaymentHeaderId"),'') as contract,
    nullif(btrim(r."TreatmentId"),'') as treatment,
    (r."PaymentDescription" ~* 'renegoci|reparcel|reacordo' or r."TransferNotes" ~* 'renegoci|reparcel|reacordo') as mentioned
  from public.clinicorp_payment_snapshot s
  cross join bounds b
  cross join lateral jsonb_to_record(s.raw) r("z_Inserted_Date" text,"z_LastChange_Date" text,
    "OriginalDueDate" text,"ReceivedDate" text,"ConfirmedDate" text,
    "PaymentHeaderId" text,"TreatmentId" text,"PaymentDescription" text,"TransferNotes" text)
  where nullif(btrim(s.clinicorp_patient_id),'') is not null
    and s.payment_form ilike '%boleto%' and not s.cancelled and s.amount > 0
    and ((s.source_presence='present' and s.due_date>=b.start_day)
      or (s.source_presence='missing' and not s.payment_confirmed and not s.payment_received and s.due_date<b.end_day))
), reissued as (
  select s.unit_id, s.clinicorp_patient_id,
    case when s.issued>s.original and s.issued between b.start_day and least(b.end_day,s.due_date) then s.issued
         when s.edited>s.original and s.edited between b.start_day and least(b.end_day,s.due_date)
           and s.edited is distinct from s.received and s.edited is distinct from s.confirmed
           and (not (s.payment_received or s.payment_confirmed) or s.edited<least(s.received,s.confirmed))
           then s.edited
         when s.mentioned then coalesce(s.edited,s.issued,s.posting_day) end as event_day,
    null::text as origin_id, s.title as suggested_id,
    case when s.mentioned then 'Clinicorp registrou menção a renegociação. Conferir a data e os boletos.'
         when s.issued>s.original and s.issued between b.start_day and least(b.end_day,s.due_date)
           then 'Clinicorp emitiu boleto após o vencimento original. Conferir o acordo.'
         else 'Vencimento prorrogado e alteração após o prazo original no Clinicorp. Conferir se houve acordo.' end as reason
  from bills s cross join bounds b
  where s.source_presence='present' and (s.mentioned or s.due_date>s.original)
), replaced as (
  select n.unit_id, n.clinicorp_patient_id,n.issued as event_day,o.title as origin_id,
    null::text as suggested_id,
    'Boleto vencido ausente no Clinicorp e nova emissão no mesmo contrato ou tratamento. Conferir a substituição.' as reason
  from bills o join bills n on n.unit_id=o.unit_id and n.clinicorp_patient_id=o.clinicorp_patient_id
    and n.title<>o.title and n.issued>o.due_date and n.issued<=n.due_date
    and ((n.contract=o.contract and n.contract not in ('0','null','undefined','-'))
      or (n.treatment=o.treatment and n.treatment not in ('0','null','undefined','-')))
  where o.source_presence='missing' and n.source_presence='present'
), clues as (
  select * from reissued union all select * from replaced
)
select c.unit_id,c.clinicorp_patient_id,c.event_day,
  coalesce(array_agg(distinct c.origin_id order by c.origin_id) filter(where c.origin_id is not null),'{}'::text[]) as origin_ids,
  coalesce(array_agg(distinct c.suggested_id order by c.suggested_id) filter(where c.suggested_id is not null),'{}'::text[]) as suggested_ids,
  string_agg(distinct c.reason,' ' order by c.reason) as reason
from clues c cross join bounds b
where c.event_day between b.start_day and b.end_day
group by c.unit_id,c.clinicorp_patient_id,c.event_day
), contacts as materialized (
  select c.unit_id,pu.clinicorp_patient_id,i.clinicorp_installment_id as title,c.id as case_id,
    (e.occurred_at at time zone 'America/Sao_Paulo')::date as event_day,
    e.outcome='renegotiated' as formal,e.performed_by,e.id,e.occurred_at,e.notes
  from public.collection_interactions e
  join public.collection_cases c on c.id=e.collection_case_id and c.unit_id=e.unit_id
  join public.patient_units pu on pu.id=c.patient_unit_id and pu.unit_id=c.unit_id
  join public.installments i on i.id=c.installment_id and i.unit_id=c.unit_id
  join public.clinicorp_payment_snapshot s on s.unit_id=c.unit_id and s.clinicorp_payment_id=i.clinicorp_installment_id
    and s.clinicorp_patient_id=pu.clinicorp_patient_id
  where (e.outcome='renegotiated' or e.notes ~* 'renegoci|reparcel|reacordo')
    and e.occurred_at >= timestamptz '2026-01-01 00:00:00-03' and e.occurred_at<=now()
    and i.source='clinicorp' and s.payment_form ilike '%boleto%'
    and i.due_date < (e.occurred_at at time zone 'America/Sao_Paulo')::date
    and not exists(select from private.ra_claims l where l.unit_id=c.unit_id and l.title=i.clinicorp_installment_id)
), signals as (
  select unit_id,clinicorp_patient_id,event_day,origin_ids,suggested_ids,reason,null::uuid as author_id from external_clues
  union all
  select unit_id,clinicorp_patient_id,event_day,array_agg(distinct title),'{}'::text[],
    case when bool_or(formal) then 'Acordo registrado na régua. Conferir o primeiro boleto e o cronograma.'
      else 'Menção em contato da régua. Verificar se a proposta foi aceita.' end,
    case when count(distinct performed_by) filter(where formal)=1 then
      (max(performed_by::text) filter(where formal))::uuid end
  from contacts group by 1,2,3
), combined as (
  select unit_id,clinicorp_patient_id,event_day,string_agg(distinct reason,' ' order by reason) as reason,
    max(author_id::text)::uuid as author_id from signals group by 1,2,3
), prepared as (
  select c.*,array(select distinct t from signals s cross join lateral unnest(s.origin_ids) t
      where s.unit_id=c.unit_id and s.clinicorp_patient_id=c.clinicorp_patient_id and s.event_day=c.event_day
      order by t) as old_ids,
    array(select distinct t from signals s cross join lateral unnest(s.suggested_ids) t
      where s.unit_id=c.unit_id and s.clinicorp_patient_id=c.clinicorp_patient_id and s.event_day=c.event_day
      order by t) as new_ids
  from combined c
), labeled as (
  select p.*,b.patient_name,case when nullif(p.old_ids,'{}') is not null then p.old_ids else b.prior_ids end as chosen
  from prepared p cross join lateral (
    select max(s.patient_name) as patient_name,
      coalesce(array_agg('prior:'||s.clinicorp_payment_id order by s.clinicorp_payment_id)
        filter(where s.clinicorp_payment_id=any(p.new_ids) and private.fiscal_clinicorp_day(s.raw->>'OriginalDueDate')<p.event_day
         and s.due_date>=p.event_day),'{}'::text[]) as prior_ids
    from unnest(p.old_ids||p.new_ids) t join public.clinicorp_payment_snapshot s on s.unit_id=p.unit_id
      and s.clinicorp_payment_id=t and s.clinicorp_patient_id=p.clinicorp_patient_id
  ) b where b.patient_name is not null
)
insert into private.ra_records(id,unit_id,patient_key,patient_name,phase,day,origin_ids,suggested_ids,reason,author_id)
select 'h:'||l.unit_id||':'||l.clinicorp_patient_id||':'||l.event_day,l.unit_id,l.clinicorp_patient_id,l.patient_name,
  'review',l.event_day,l.chosen,l.new_ids,l.reason,l.author_id from labeled l
where not exists(select from private.ra_claims k where k.unit_id=l.unit_id and k.title=any(l.old_ids||l.new_ids))
on conflict(id) do nothing;
get diagnostics added = row_count;

-- Keep the author of the original contact separate from the reviewer's identity.
insert into private.ra_events(agreement,happened,actor,action,note,details)
select a.id,e.occurred_at,e.performed_by,'history',coalesce(nullif(e.notes,''),'Renegociação na régua'),
  jsonb_build_object('interaction',e.id)
from private.ra_records a join public.patient_units pu on pu.unit_id=a.unit_id and pu.clinicorp_patient_id=a.patient_key
join public.collection_cases c on c.patient_unit_id=pu.id and c.unit_id=pu.unit_id
join public.collection_interactions e on e.collection_case_id=c.id and e.unit_id=c.unit_id
where a.phase='review' and a.day=(e.occurred_at at time zone 'America/Sao_Paulo')::date
and (e.outcome='renegotiated' or e.notes ~* 'renegoci|reparcel|reacordo')
and not exists(select from private.ra_events v where v.agreement=a.id and v.details->>'interaction'=e.id::text);

insert into private.ra_records(id,unit_id,patient_key,patient_name,phase,day,author_id,origin_ids,original,revision)
select 'c:'||c.id,c.unit_id,pu.clinicorp_patient_id,p.full_name,'negotiating',
  (e.occurred_at at time zone 'America/Sao_Paulo')::date,e.performed_by,
  array[i.clinicorp_installment_id],i.expected_amount-i.paid_amount,1
from public.collection_cases c join public.patient_units pu on pu.id=c.patient_unit_id and pu.unit_id=c.unit_id
join public.patients p on p.id=pu.patient_id join public.installments i on i.id=c.installment_id and i.unit_id=c.unit_id
join lateral (select * from public.collection_interactions x where x.collection_case_id=c.id and x.unit_id=c.unit_id
  and x.outcome<>'note' order by x.occurred_at desc,x.id desc limit 1) e on true
where c.status='negotiating' and e.outcome='negotiation' and e.occurred_at>=timestamptz '2026-01-01 00:00:00-03'
  and i.clinicorp_installment_id is not null and pu.clinicorp_patient_id is not null and i.clinicorp_source_state='open'
  and not exists(select from private.ra_claims k where k.unit_id=c.unit_id and k.title=i.clinicorp_installment_id)
on conflict(id) do nothing;
return added;
end;
$body$;
revoke all on function private.ra_import_history() from public,anon,authenticated;
