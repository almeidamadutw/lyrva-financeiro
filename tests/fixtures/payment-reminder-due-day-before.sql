-- Synthetic legacy tasks, loaded after the previous reminder trigger.
do $$
declare d date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform private.test_create_reminder_installment(101,d+1);
  perform private.test_create_reminder_installment(102,d);
  perform private.test_create_reminder_installment(103,d);
  perform private.test_create_reminder_installment(104,d-1);
  for n in 105..121 loop
    perform private.test_create_reminder_installment(n,d+1,case n when 112 then 4 when 120 then 5 else 1 end);
  end loop;
  perform private.test_create_reminder_installment(122,d,2);
end;
$$;

-- Reproduce existing pending/cancelled D-1 rows without causing financial writes.
insert into public.financial_tasks(unit_id,patient_id,installment_id,title,kind,status,due_at,task_key)
select i.unit_id,i.id,i.id,'Lembrete legado fictício','payment_reminder',
  case when i.id=103 then 'cancelled' else 'pending' end,
  ((i.due_date-1)::timestamp at time zone 'America/Sao_Paulo'),'payment_reminder:'||i.id
from public.installments i where i.id in (102,103,104,120,122)
on conflict(task_key) where task_key is not null do nothing;

-- Change source data without running the installment trigger, so backfill must
-- remove now-ineligible tasks. All records and values are synthetic.
alter table public.installments disable trigger sync_installment_payment_reminder;
update public.installments set status='paid',clinicorp_source_state='paid',paid_amount=100 where id=105;
update public.installments set status='cancelled',clinicorp_source_state='cancelled' where id=106;
update public.installments set clinicorp_source_state='unknown' where id=117;
update public.installments set source='manual' where id=118;
alter table public.installments enable trigger sync_installment_payment_reminder;
update public.patients set reminder_opt_out=true where id=107;
update public.patient_units set reminder_opt_out=true where id=108;
update public.patient_units set settled_at=now() where id=109;
update public.payment_plans set archived_at=now() where id=110;
update public.payment_plans set status='cancelled' where id=111;
update public.payment_plans set payment_method='card' where id=119;
update public.patient_units set is_active=false where id=121;
update public.financial_tasks set status='in_progress' where installment_id=113;
update public.financial_tasks set status='completed',completed_at=now() where installment_id=114;
delete from public.financial_tasks where installment_id=115;
update public.financial_tasks set dismissed_at=now() where installment_id=116;

insert into public.collection_cases values(1,1,101,'pending_contact',now()+interval '3 days');
insert into public.financial_tasks(unit_id,patient_id,installment_id,collection_case_id,title,kind,status,due_at,task_key)
values(1,101,101,1,'Cobrança fictícia','collection_call','pending',now()+interval '3 days','collection_call:101');
create table private.test_collection_before as select to_jsonb(c) as row_data from public.collection_cases c;
create table private.test_collection_task_before as select to_jsonb(t) as row_data from public.financial_tasks t where kind='collection_call';
create table private.test_installments_before as select to_jsonb(i) as row_data from public.installments i;
create table private.test_reminder_history_before as select to_jsonb(t) as row_data from public.financial_tasks t where status in ('in_progress','completed');
