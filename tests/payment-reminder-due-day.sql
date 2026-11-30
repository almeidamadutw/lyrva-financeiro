-- Run only with run-payment-reminder-due-day.mjs in an isolated in-memory database.
-- No patient data, external calls, messages or changes to a hosted database.
begin;
set local timezone = 'Pacific/Auckland';
create table private.test_results (scenario text not null);
create function private.test_assert(p_condition boolean,p_scenario text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'FAILED: %',p_scenario; end if;
  insert into private.test_results values(p_scenario);
end;
$$;

do $$
declare d date := (now() at time zone 'America/Sao_Paulo')::date;
declare report jsonb;
begin
  perform private.test_assert(
    (select bool_and(payment_reminder_days_before=0) from public.units where id in (1,2))
    and (select payment_reminder_days_before=1 from public.units where id=3),
    'D0 applies to Sorocaba and Salto without changing another unit');

  insert into public.units(id,code,name) values(999,'new_test','Unidade nova fictícia');
  perform private.test_assert((select payment_reminder_days_before=0 from public.units where id=999),
    'New units default to zero days before the due date');
  begin
    update public.units set payment_reminder_days_before=-1 where id=999;
    raise exception 'Negative reminder offset unexpectedly accepted';
  exception when check_violation then null;
  end;
  begin
    update public.units set payment_reminder_days_before=31 where id=999;
    raise exception 'Reminder offset above limit unexpectedly accepted';
  exception when check_violation then null;
  end;
  perform private.test_assert(true,'Offset constraint accepts D0 and keeps lower/upper bounds');

  perform private.test_assert(
    (select count(*)=5 and bool_and(t.status='pending' and (t.due_at at time zone 'America/Sao_Paulo')::date=i.due_date)
     from public.financial_tasks t join public.installments i on i.id=t.installment_id
     where t.kind='payment_reminder' and i.id in (101,102,103,115,122)),
    'Backfill reschedules future/today tasks, restores today and creates a missing reminder');
  perform private.test_assert(
    (select bool_and(status='cancelled') from public.financial_tasks
     where kind='payment_reminder' and installment_id in (104,105,106,107,108,109,110,111,117,118,119,121)),
    'Past, paid, cancelled, opted-out, settled, archived and invalid-source tasks are excluded');
  perform private.test_assert(
    (select jsonb_agg(row_data order by row_data->>'id') from private.test_reminder_history_before)
      = (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)->>'id') from public.financial_tasks t where status in ('in_progress','completed')),
    'Backfill preserves approved and completed task history byte-for-byte');
  perform private.test_assert((select dismissed_at is not null from public.financial_tasks where installment_id=116 and kind='payment_reminder'),
    'Backfill preserves dismissed notification state');
  perform private.test_assert(
    (select jsonb_agg(row_data order by row_data->>'id') from private.test_collection_before)
      = (select jsonb_agg(to_jsonb(c) order by to_jsonb(c)->>'id') from public.collection_cases c)
    and (select jsonb_agg(row_data order by row_data->>'id') from private.test_collection_task_before)
      = (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)->>'id') from public.financial_tasks t where kind='collection_call')
    and (select bool_and(collection_start_business_days=3) from public.units),
    'Migration preserves collection cases, tasks and three-business-day timing');
  perform private.test_assert(
    (select jsonb_agg(row_data order by row_data->>'id') from private.test_installments_before)
      = (select jsonb_agg(to_jsonb(i) order by to_jsonb(i)->>'id') from public.installments i),
    'Migration does not mutate installments or financial amounts');

  -- New records exercise the actual migrated trigger, not a test copy of it.
  perform private.test_create_reminder_installment(201,d);
  perform private.test_create_reminder_installment(202,d+1);
  perform private.test_create_reminder_installment(203,d-1);
  perform private.test_create_reminder_installment(204,d);
  perform private.test_create_reminder_installment(205,d);
  perform private.test_create_reminder_installment(206,d);
  perform private.test_create_reminder_installment(207,d);
  perform private.test_create_reminder_installment(208,d,2);
  perform private.test_create_reminder_installment(209,d+1);
  perform private.test_create_reminder_installment(210,d,4);
  perform private.test_create_reminder_installment(211,d,5);
  perform private.test_create_reminder_installment(212,d);
  perform private.test_assert(
    (select count(*)=2 and bool_and(t.status='pending' and t.due_at=(i.due_date::timestamp at time zone 'America/Sao_Paulo'))
     from public.financial_tasks t join public.installments i on i.id=t.installment_id
     where t.kind='payment_reminder' and i.id in (201,202))
    and not exists(select 1 from public.financial_tasks where installment_id=203 and kind='payment_reminder'),
    'Trigger generates today/future reminders at Sao Paulo midnight, never a new past reminder');
  perform private.test_assert(
    not exists(select 1 from public.financial_tasks where installment_id in (210,211) and kind='payment_reminder'),
    'Inactive units and units without an assignee do not receive new reminders');

  update public.installments set expected_amount=expected_amount where id=201;
  update public.installments set expected_amount=expected_amount where id=201;
  perform private.test_assert((select count(*)=1 from public.financial_tasks where installment_id=201 and kind='payment_reminder'),
    'Repeated Clinicorp-style updates do not duplicate a reminder');
  update public.installments set due_date=d+4 where id=202;
  perform private.test_assert((select (due_at at time zone 'America/Sao_Paulo')::date=d+4 from public.financial_tasks where installment_id=202 and kind='payment_reminder'),
    'Changing an open installment due date moves its existing pending task');

  update public.installments set expected_amount=expected_amount where id in (113,114);
  perform private.test_assert(
    (select jsonb_agg(row_data order by row_data->>'id') from private.test_reminder_history_before)
      = (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)->>'id') from public.financial_tasks t where installment_id in (113,114) and kind='payment_reminder'),
    'Normal synchronization preserves approved and completed tasks');
  update public.installments set status='paid',clinicorp_source_state='paid',paid_amount=100 where id=206;
  update public.patients set reminder_opt_out=true where id=207;
  update public.installments set expected_amount=expected_amount where id=207;
  update public.installments set status='paid',clinicorp_source_state='paid',paid_amount=100 where id=113;
  perform private.test_assert(
    (select bool_and(status='cancelled') from public.financial_tasks where kind='payment_reminder' and installment_id in (113,206,207)),
    'A payment or opt-out cancels pending work, including an approved unpaid reminder');

  -- Isolate the preflight set. Include stale source, bad phone, wrong day,
  -- an already approved row and a valid row in a different permitted unit.
  update public.financial_tasks set status='completed'
    where kind='payment_reminder' and installment_id<200;
  update public.clinicorp_payment_snapshot set source_presence_checked_at=now()-interval '25 hours' where clinicorp_payment_id='installment-204';
  update public.patients set phone='invalid' where id=205;
  update public.financial_tasks set due_at=(d::timestamp at time zone 'America/Sao_Paulo') where installment_id=209 and kind='payment_reminder';
  update public.financial_tasks set status='in_progress' where installment_id=212 and kind='payment_reminder';
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
  report := public.get_boleto_reminder_preflight(d,'sorocaba');
  perform private.test_assert(
    (report->>'eligiblePreview')::integer=1
    and (report->>'sourceUnverified')::integer=1
    and (report->>'missingPhone')::integer=1
    and (report->>'wrongDay')::integer=1
    and (report->>'alreadyApproved')::integer=1,
    'Preflight accepts only the selected due date and retains source, phone and approval protections');
  perform private.test_assert(
    (public.get_boleto_reminder_preflight(d,null)->>'eligiblePreview')::integer=1
    and (public.get_boleto_reminder_preflight(d,'salto_de_pirapora')->>'totalTasks')::integer=0,
    'Preflight never leaks another unit even when its code is requested explicitly');
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
  perform private.test_assert((public.get_boleto_reminder_preflight(d,'salto_de_pirapora')->>'eligiblePreview')::integer=1,
    'The second authorized unit receives its own D0 result');
  perform private.test_assert(
    (public.get_boleto_reminder_preflight(d+32,null)->>'available')::boolean=false
    and (public.get_boleto_reminder_preflight(null,null)->>'available')::boolean=false,
    'Preflight retains its bounded date window and rejects a missing date');

  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform public.get_boleto_reminder_preflight(d,null);
    raise exception 'Anonymous session unexpectedly accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
  begin
    perform public.get_boleto_reminder_preflight(d,null);
    raise exception 'Inactive account unexpectedly accepted';
  exception when insufficient_privilege then null;
  end;
  perform private.test_assert(
    not has_function_privilege('anon','public.get_boleto_reminder_preflight(date,text)','execute')
    and has_function_privilege('authenticated','public.get_boleto_reminder_preflight(date,text)','execute'),
    'Anonymous/inactive sessions remain denied and RPC privileges are preserved');
  perform private.test_assert(not exists(select 1 from public.message_events),
    'Neither migration nor validation schedules or sends any WhatsApp message');
end;
$$;

select count(*) as scenarios_passed,jsonb_agg(scenario) as scenarios from private.test_results;
rollback;
