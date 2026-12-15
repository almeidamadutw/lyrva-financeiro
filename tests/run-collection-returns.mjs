// Isolated PostgreSQL only. Use the same optional PGlite runner as the reminder tests.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const path = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : "@electric-sql/pglite");
const read = file => readFile(new URL("../" + file, import.meta.url), "utf8");
const db = new PGlite();
const login = user => db.exec(`reset role; set role authenticated;
  set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000${user}';`);
const report = async (unit = null) => (await db.query(
  "select public.get_collection_payment_returns($1) as data", [unit])).rows[0].data;

try {
  await db.exec(await read("tests/fixtures/payment-reminder-due-day-schema.sql"));
  const source = await read("supabase/migrations/20261019170000_use_clinicorp_installment_payment_form.sql");
  const fiscal = await read("supabase/migrations/20261204140254_unified_paid_boleto_fiscal_queue.sql");
  await db.exec(source.slice(source.indexOf("CREATE OR REPLACE FUNCTION"), source.indexOf("REVOKE ALL")));
  await db.exec(fiscal.slice(fiscal.indexOf("create or replace function"), fiscal.indexOf("revoke all")));
  await db.exec(`
    grant usage on schema private to authenticated;
    alter table profiles add role text default 'membro', add operational_area text default 'collections';
    alter table collection_cases add patient_unit_id bigint, add closed_at timestamptz, add eligible_at date;
    alter table installments add confirmed_at timestamptz;
    create table collection_interactions(unit_id bigint, collection_case_id bigint, occurred_at timestamptz, outcome text, notes text);
    create table payments(unit_id bigint, installment_id bigint, source text, status text, reversed_at timestamptz);
    select private.test_create_reminder_installment(n, '2025-01-01', case when n=2 then 2 else 1 end)
      from generate_series(1,20) n;
    insert into collection_cases(id,unit_id,installment_id,status,patient_unit_id,closed_at,eligible_at)
      select id,unit_id,id,'closed',id,'2025-01-10','2025-01-06' from installments;
    insert into collection_interactions
      select unit_id,id,'2025-01-11T01:00Z',
        case when id=3 then 'promise' when id=4 then 'contact' when id=5 then 'payment_reported' else 'renegotiated' end,
        case when id=4 then 'Avaliar renegociação' end
      from installments;
    insert into collection_interactions select * from collection_interactions where collection_case_id=1;
    update installments set paid_amount=100, status='paid', clinicorp_source_state='paid', confirmed_at='2025-01-11';
    update clinicorp_payment_snapshot set payment_confirmed=true,
      raw='{"ReceivedDate":"2025-01-10","ConfirmedDate":"2025-01-11","PaymentHeaderId":"A","TreatmentId":"T"}';
    update clinicorp_payment_snapshot set payment_confirmed=false where clinicorp_patient_id='patient-6';
    update clinicorp_payment_snapshot set cancelled=true where clinicorp_patient_id='patient-7';
    update clinicorp_payment_snapshot set source_presence='missing' where clinicorp_patient_id='patient-8';
    update clinicorp_payment_snapshot set raw='{"ReceivedDate":"2025-01-09","ConfirmedDate":"2025-01-11"}' where clinicorp_patient_id='patient-9';
    update clinicorp_payment_snapshot set amount=99 where clinicorp_patient_id='patient-10';
    update clinicorp_payment_snapshot set clinicorp_patient_id='patient-1' where clinicorp_patient_id='patient-11';
    insert into payments values(1,12,'clinicorp','reversed',now());
    update clinicorp_payment_snapshot set raw='{}' where clinicorp_patient_id='patient-13';
    update installments set confirmed_at=null where id=14;
    update collection_cases set status='promise', closed_at=null where id=15;
    update clinicorp_payment_snapshot set raw='{"ReceivedDate":"2025-01-10","ExternalStatus":"CANCELLED"}' where clinicorp_patient_id='patient-16';
    update installments set status='cancelled', clinicorp_source_state='missing' where id in (17,18);
    insert into payment_plans(id,unit_id,patient_unit_id,payment_method)
      select id+100,1,id,'pix' from installments where id in (17,18,19,20);
    insert into installments(id,unit_id,payment_plan_id,clinicorp_installment_id,due_date,status,clinicorp_source_state,confirmed_at,paid_amount)
      select n,1,case when n=220 then 120 else n end,'new-'||n,'2025-01-21','paid','paid',now(),100
      from unnest(array[117,118,119,120,220]) n;
    insert into clinicorp_payment_snapshot(unit_id,clinicorp_payment_id,clinicorp_patient_id,due_date,amount,payment_form,payment_confirmed,raw)
      select 1,clinicorp_installment_id,'patient-'||(id%100),due_date,100,'Pix',true,
        jsonb_build_object('ConfirmedDate',case when id=220 then '2025-02-10' else '2025-01-10' end,
          'TreatmentId',case when id=118 then 'U' else 'T' end,'PaymentHeaderId','B')
      from installments where id>100;
    update installments set status='overdue', clinicorp_source_state='open', paid_amount=0 where id=119;
    update payment_plans set payment_method='boleto' where id=119;
    insert into collection_cases(id,unit_id,installment_id,status,patient_unit_id,eligible_at)
      values(119,1,119,'pending_contact',19,'2025-02-01');
  `);
  const migration = await read("supabase/migrations/20261215131138_collection_payment_returns.sql");
  await db.exec(migration);
  await db.exec(migration);
  await assert.rejects(report(), { code: "42501" });
  await db.exec("set role anon");
  await assert.rejects(report(), { code: "42501" });
  await login(1);
  const result = await report();
  const person = n => result.find(row => row.patient === "Paciente fictício " + n);
  assert.equal(result.length, 5);
  assert.deepEqual(person(1), { patient: "Paciente fictício 1", unit: "Unidade de teste A", eventDay: "2025-01-10",
    paidDay: "2025-01-10", amount: 100, status: "confirmed" });
  assert.equal(person(4).status, "note");
  assert.equal(person(17).status, "confirmed", "New plan, same treatment");
  assert.equal(person(18).status, "unlinked");
  assert.equal(person(20).amount, 200, "Two payments on first day, none from later days");
  assert.deepEqual(await report("sorocaba"), result);
  await assert.rejects(report("salto_de_pirapora"), { code: "42501" });
  await login(2);
  assert.deepEqual((await report()).map(row => row.patient), ["Paciente fictício 2"]);
  await login(3);
  await assert.rejects(report(), { code: "42501" });
  await db.exec("reset role; update profiles set role='suporte'");
  await login(1);
  await assert.rejects(report(), { code: "42501" });
  console.log("Collection returns passed. 20 synthetic patients, access restrictions, repeatable migration.");
} finally {
  await db.close();
}
