-- Isolated contact-routing tests. All records are synthetic.
begin;
create table private.test_results (scenario text not null);
create function private.test_assert(p_condition boolean, p_scenario text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'FAILED: %', p_scenario;
  end if;
  insert into private.test_results values (p_scenario);
end;
$$;

do $$
declare
  d date := (now() at time zone 'America/Sao_Paulo')::date;
  request_ids bigint[];
  report jsonb;
  matches jsonb;
begin
  update public.financial_tasks set status = 'completed' where kind = 'payment_reminder';
  for n in 311..325 loop
    perform private.test_create_reminder_installment(n,
      case when n = 320 then d + 1 else d end, case when n = 321 then 2 else 1 end);
    update public.clinicorp_payment_snapshot
    set raw = jsonb_build_object(
      'PayerName', '   Ágata Teste   ',
      'PayerPhone', '1190000' || lpad(n::text, 4, '0')
    ) where clinicorp_payment_id = 'installment-' || n;
  end loop;
  update public.patients set phone = null where id = 311;
  update public.clinicorp_payment_snapshot set raw = raw - 'PayerPhone' where clinicorp_payment_id = 'installment-312';
  update public.clinicorp_payment_snapshot set raw = raw - 'PayerName' where clinicorp_payment_id = 'installment-313';
  update public.clinicorp_payment_snapshot set source_presence_checked_at = now() - interval '25 hours'
    where clinicorp_payment_id = 'installment-314';
  update public.patients set reminder_opt_out = true where id = 315;
  update public.patient_units set reminder_opt_out = true where id = 316;
  update public.financial_tasks set status = 'in_progress' where installment_id = 317;
  update public.clinicorp_payment_snapshot set payment_confirmed = true where clinicorp_payment_id = 'installment-318';
  update public.clinicorp_payment_snapshot set cancelled = true where clinicorp_payment_id = 'installment-319';
  update public.financial_tasks set due_at = (d::timestamp at time zone 'America/Sao_Paulo')
    where installment_id = 320;
  update public.clinicorp_payment_snapshot set clinicorp_patient_id = 'different-patient'
    where clinicorp_payment_id = 'installment-322';
  update public.clinicorp_payment_snapshot set raw = '{}' where clinicorp_payment_id = 'installment-323';
  insert into public.clinicorp_payment_snapshot(unit_id, clinicorp_payment_id, clinicorp_patient_id, due_date, amount, raw)
    values (2, 'installment-323', 'patient-323', d, 100, '{"PayerName":"Outra Unidade","PayerPhone":"11900009999"}');
  update public.financial_tasks set patient_id = 312 where installment_id = 324;
  update public.patients set settled_at = now() where id = 325;

  select array_agg(t.id order by t.id) into request_ids
  from public.financial_tasks t where t.installment_id between 311 and 325;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
  report := public.get_boleto_reminder_preflight(d, 'sorocaba');
  perform private.test_assert(
    report @> jsonb_build_object(
      'available', true, 'totalTasks', 14, 'eligiblePreview', 1, 'missingPhone', 3,
      'sourceUnverified', 5, 'excluded', 3, 'wrongDay', 1, 'alreadyApproved', 1
    ),
    'Preflight verifies the payer and preserves the date, workflow, exclusion and source counters');

  select jsonb_agg(to_jsonb(p) order by p.task_id) into matches
  from public.get_boleto_reminder_payers(d, request_ids) p;
  perform private.test_assert(
    matches = jsonb_build_array(
      jsonb_build_object('task_id', request_ids[1], 'payer_first_name', 'Ágata', 'payer_phone_last4', '0311'),
      jsonb_build_object('task_id', request_ids[7], 'payer_first_name', 'Ágata', 'payer_phone_last4', '0317')
    ),
    'Masked lookup returns only the exact payer for valid pending and approved tasks in the permitted unit');
  perform private.test_assert(
    not exists (select 1 from public.get_boleto_reminder_payers(d, request_ids[2:6]))
    and not exists (select 1 from public.get_boleto_reminder_payers(d, request_ids[8:15])),
    'No recipient fallback for a partial payer, stale title, exclusion, paid/cancelled title, wrong day or different identity');
  perform private.test_assert(
    not exists (select 1 from public.get_boleto_reminder_payers(d, array[request_ids[13]]))
    and (select phone is null from public.patients where id = 311),
    'The same external title in another unit cannot substitute a payer and patient phone remains untouched');
  perform private.test_assert(
    not exists (select 1 from public.get_boleto_reminder_payers(d, null))
    and not exists (select 1 from public.get_boleto_reminder_payers(d + 32, request_ids)),
    'Masked lookup requires task IDs and keeps its selected day within the preflight window');

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
  perform private.test_assert(
    (select count(*) = 1 and min(task_id) = request_ids[11]
     from public.get_boleto_reminder_payers(d, request_ids)),
    'Another unit only sees the payer for its own task even when every unit task ID is supplied');
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.get_boleto_reminder_payers(d, request_ids);
    raise exception 'Anonymous lookup unexpectedly accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
  begin
    perform public.get_boleto_reminder_payers(d, request_ids);
    raise exception 'Inactive user lookup unexpectedly accepted';
  exception when insufficient_privilege then null;
  end;
  perform private.test_assert(
    not has_function_privilege('anon', 'public.get_boleto_reminder_payers(date,bigint[])', 'execute')
    and has_function_privilege('authenticated', 'public.get_boleto_reminder_payers(date,bigint[])', 'execute')
    and not has_function_privilege('authenticated',
      'private.get_boleto_reminder_task_candidates(date,text,bigint[])', 'execute'),
    'Public lookup requires an active authenticated account and the raw phone helper is private');
  perform private.test_assert(not exists (select 1 from public.message_events),
    'Recipient lookup does not schedule any WhatsApp messages');
end;
$$;

select count(*) as scenarios_passed, jsonb_agg(scenario) as scenarios from private.test_results;
rollback;
