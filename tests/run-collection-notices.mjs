// Isolated PostgreSQL only. No real identities, network calls or messages.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const path = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : "@electric-sql/pglite");
const db = new PGlite();
const read = file => readFile(new URL("../" + file, import.meta.url), "utf8");
const login = user => db.exec(`reset role; set role authenticated;
  set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000${user}';`);
const simulate = async sql => {
  await db.exec("reset role;" + sql);
  await login(1);
};
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const list = (unit = null) => scalar("select public.get_collection_notices($1)", [unit]);
const save = (id, kind, channel = null, revision = 0, note = "") =>
  scalar("select public.record_collection_notice($1,$2,$3,$4,$5)", [id, kind, channel, note, revision]);
const legacyProtest = (id, channel = "call") =>
  scalar("select public.register_collection_interaction($1, 'protest', 'Teste', null, $2)", [id, channel]);
const denied = { code: "42501" };
const invalid = { code: "22023" };
const unavailable = { code: "55000" };
const sor = "whatsapp_sorocaba";
const sal = "whatsapp_salto";

try {
  await db.exec(await read("tests/fixtures/payment-reminder-due-day-schema.sql"));
  const methods = await read("supabase/migrations/20261019170000_use_clinicorp_installment_payment_form.sql");
  const verification = await read("supabase/migrations/20261015140038_guard_unverified_clinicorp_collection_values.sql");
  await db.exec(methods.slice(methods.indexOf("CREATE OR REPLACE FUNCTION"), methods.indexOf("REVOKE ALL")));
  await db.exec(verification.slice(0, verification.indexOf("create or replace function public.request")));
  await db.exec(`
    grant usage on schema private to authenticated;
    alter table profiles add role text default 'membro', add operational_area text default 'financeiro',
      add full_name text default 'Equipe de teste';
    insert into profiles(user_id,role) values ('00000000-0000-0000-0000-000000000004','gestora'),
      ('00000000-0000-0000-0000-000000000005','suporte');
    insert into profile_units select user_id,1 from profiles where role <> 'membro';
    create function private.current_user_can_manage_collections(u bigint)
    returns boolean language sql stable as $$
      select private.has_unit_access(u) and right(auth.uid()::text,1) in ('1','2')
    $$;
    alter table collection_cases add patient_unit_id bigint, add eligible_at date, add responsible_user_id uuid,
      add protested_at timestamptz, add updated_at timestamptz default now(), add closed_at timestamptz,
      add outcome text, add unique(id, unit_id), add unique(installment_id);
    create table collection_interactions(id bigint generated always as identity primary key,
      unit_id bigint,collection_case_id bigint,performed_by uuid,channel text,outcome text,notes text,next_action_at timestamptz);
    create index on collection_cases(patient_unit_id);
    create index on patient_units(unit_id, patient_id);

    create function private.test_portfolio(lo int, hi int) returns void language plpgsql as $$
    begin
      perform private.test_create_reminder_installment(n, (now() at time zone 'America/Sao_Paulo')::date - 65,
        case when n=2 then 2 else 1 end) from generate_series(lo,hi) n;
      insert into installments(id, unit_id, payment_plan_id, installment_number, clinicorp_installment_id, due_date)
        select id+10000, unit_id, id, 2, 'second-'||id, due_date+30 from installments where id between lo and hi and id<>3;
      insert into clinicorp_payment_snapshot(unit_id, clinicorp_payment_id, clinicorp_patient_id, due_date, amount)
        select unit_id, clinicorp_installment_id, 'patient-' || payment_plan_id, due_date, expected_amount
        from installments where id between lo+10000 and hi+10000;
      insert into collection_cases (id, unit_id, installment_id, status, patient_unit_id, eligible_at)
        select id,unit_id,id,'pending_contact',payment_plan_id,due_date+5 from installments where payment_plan_id between lo and hi;
    end; $$;
    select private.test_portfolio(1,9);
    update patient_units set patient_id = 1 where id = 2;
    update collection_cases set eligible_at = (now() at time zone 'America/Sao_Paulo')::date + 1 where id=10006;
    update clinicorp_payment_snapshot set source_presence_checked_at = now()-interval '6 minutes'
      where clinicorp_payment_id = 'installment-6';
    update collection_cases set status = 'protested', protested_at = now() where id = 7;
  `);
  await db.exec(verification.slice(verification.indexOf("CREATE OR REPLACE FUNCTION public.register_collection_interaction")));
  const migration = await read("supabase/migrations/20261223125016_collection_notices.sql");
  await db.exec(migration);
  await db.exec(migration);
  await assert.rejects(list(), denied);
  await db.exec("set role anon");
  await assert.rejects(list(), denied);
  await assert.rejects(save(1, "ar_pending"), denied);
  for (const user of [3,5]) {
    await login(user);
    await assert.rejects(list(), denied);
    await assert.rejects(save(1, "ar_pending"), denied);
  }
  await login(4);
  assert.deepEqual(await list(), []);
  await assert.rejects(save(1, "ar_pending"), denied);
  await login(1);
  await assert.rejects(db.query("select * from private.collection_notice_events"), denied);
  await assert.rejects(db.query("delete from private.collection_notice_events"), denied);
  await assert.rejects(db.query("select private.notice_open_cases(1,1)"), denied);
  await assert.rejects(list("salto_de_pirapora"), denied);
  await assert.rejects(save(2, "ar_pending"), denied);
  await assert.rejects(save(3, "ar_pending"), unavailable);
  await assert.rejects(save(6, "ar_pending"), unavailable);
  await assert.rejects(save(10006, "ar_pending"), unavailable);
  await assert.rejects(save(1, "ar_pending", "email"), invalid);
  await assert.rejects(save(1, "invalid"), invalid);
  await assert.rejects(save(1, "sent", null), invalid);
  await assert.rejects(save(1, "sent", "sms"), invalid);
  await assert.rejects(save(1, "sent", "email", 0, "a".repeat(1001)), invalid);
  await assert.rejects(save(1, "ar_pending", null, null), { code: "40001" });

  // The existing single-bill action and the workbook history are independent.
  await legacyProtest(3);
  await simulate(`insert into collection_interactions(unit_id,collection_case_id,channel,outcome,notes)
    values(1,7,'system','protest','Importação histórica');`);

  let rev = await save(1, "ar_pending", null, 0, "  Revisão de teste  ");
  const [first] = await list("sorocaba");
  assert.deepEqual(first, { id: rev, unit_id: 1, patient_id: 1, case_id: 1, kind: "ar_pending",
    channel: null, note: "Revisão de teste", author: "Equipe de teste", occurred_at: first.occurred_at });
  assert.ok(Number.isFinite(Date.parse(first.occurred_at)));
  await assert.rejects(save(10001, "ar_pending", null, rev), invalid);
  await assert.rejects(save(10001, "sent", sor, 0), { code: "40001" });
  await assert.rejects(save(1, "no_reply", sor, rev), invalid);
  await assert.rejects(save(1, "seen", sor, rev), invalid);
  await assert.rejects(save(1, "replied", "email", rev), invalid);
  rev = await save(10001, "sent", sor, rev);
  await assert.rejects(save(1, "sent", sor, rev), invalid);
  await assert.rejects(save(1, "unreachable", sor, rev), invalid);
  rev = await save(1, "no_reply", sor, rev);
  rev = await save(1, "unreachable", sal, rev);
  await assert.rejects(save(1, "sent", "physical", rev), invalid);
  rev = await save(1, "sent", "email", rev);
  await assert.rejects(save(1, "seen", "email", rev), invalid);
  await assert.rejects(save(1, "sent", "physical", rev), invalid);
  rev = await save(1, "no_reply", "email", rev);
  await assert.rejects(save(1, "unreachable", "physical", rev), invalid);
  await assert.rejects(save(1, "protest_pending", null, rev), invalid);
  rev = await save(1, "sent", "physical", rev);
  await assert.rejects(save(1, "sent", "physical", rev), invalid);
  await assert.rejects(save(1, "protest_pending", null, rev), invalid);
  rev = await save(1, "no_reply", "physical", rev);
  await assert.rejects(save(1, "protest_sent", null, rev), invalid);
  rev = await save(1, "protest_pending", null, rev);
  await assert.rejects(save(1, "protest_pending", null, rev), invalid);
  await assert.rejects(save(1, "protested", null, rev), invalid);
  await assert.rejects(save(10001, "protest_sent", null, rev), invalid);
  rev = await save(1, "protest_sent", null, rev);
  await simulate("alter table collection_interactions add constraint rollback_test check (collection_case_id <> 1)");
  await assert.rejects(save(1, "protested", null, rev), { code: "23514" });
  assert.equal((await list()).at(-1).id, rev, "A failed legacy interaction must roll back the new event");
  await simulate("alter table collection_interactions drop constraint rollback_test");
  rev = await save(1, "protested", null, rev);
  await assert.rejects(save(1, "protested", null, rev), invalid);
  await db.exec("reset role");
  assert.equal(await scalar("select status from collection_cases where id=1"), "protested");
  assert.equal(await scalar("select status from collection_cases where id=10001"), "pending_contact");
  assert.equal(await scalar("select count(*) from collection_interactions where collection_case_id=1 and outcome='protest'"), 1);
  assert.equal(await scalar("select count(*) from message_events"), 0);
  await login(1);
  rev = await save(10001, "protest_pending", null, rev);
  rev = await save(1, "replied", "physical", rev);
  await assert.rejects(save(10001, "protest_sent", null, rev), invalid);

  // Same patient in a separate unit has an independent history and revision.
  await login(2);
  assert.deepEqual(await list(), []);
  const b = await save(2, "sent", sal);
  assert.deepEqual((await list()).map(e => e.id), [b]);
  await login(1);
  assert.equal((await list()).at(-1).id, rev);
  await simulate("insert into profile_units values ('00000000-0000-0000-0000-000000000001', 2)");
  assert.equal((await list("todas")).at(-1).id, b);

  // Keep AR when the original case closes but another original title is open.
  const ar = await save(4, "sent", sor);
  await simulate(`
    insert into installments(id, unit_id, payment_plan_id, installment_number, clinicorp_installment_id, due_date)
      select n,1,4,n,'new-'||n,(now() at time zone 'America/Sao_Paulo')::date-10 from generate_series(20001,20002) n;
    insert into clinicorp_payment_snapshot(unit_id, clinicorp_payment_id, clinicorp_patient_id, due_date, amount)
      select unit_id,clinicorp_installment_id,'patient-4',due_date,expected_amount from installments where id>20000;
    insert into collection_cases(id,unit_id,installment_id,status,patient_unit_id,eligible_at)
      select id,1,id,'pending_contact',4,due_date+5 from installments where id>20000;
    update collection_cases set status='closed' where id=4;
  `);
  assert.equal((await list()).find(e => e.patient_id === 4).id, ar);
  await assert.rejects(save(10004, "sent", sor, ar), invalid);
  await simulate("update installments set status='paid' where id=10004");
  assert.equal((await list()).some(e => e.patient_id === 4), false);
  await save(20001, "ar_pending");

  // Late read receipt stops the letter, late reply stops even an ongoing referral.
  rev = await save(5, "sent", sal);
  rev = await save(5, "no_reply", sal, rev);
  rev = await save(5, "unreachable", sor, rev);
  rev = await save(5, "unreachable", "email", rev);
  rev = await save(5, "seen", sal, rev);
  await assert.rejects(save(5, "sent", "physical", rev), invalid);
  rev = await save(5, "protest_pending", null, rev);
  rev = await save(5, "protest_sent", null, rev);
  rev = await save(10005, "replied", sal, rev);
  await assert.rejects(save(5, "protested", null, rev), invalid);
  await assert.rejects(save(5, "replied", sal, rev), invalid);
  rev = await save(7, "sent", sor);
  rev = await save(7, "seen", sor, rev);
  await assert.rejects(save(7, "protest_pending", null, rev), invalid);
  await assert.rejects(save(7, "sent", "email", rev), invalid);
  rev = await save(10007, "protest_pending", null, rev);
  rev = await save(10007, "protest_sent", null, rev);
  await save(10007, "protested", null, rev, "X");

  const previous = await list();
  await simulate(`
    select private.test_portfolio(10,1010);
    insert into private.collection_notice_events(unit_id,patient_id,case_id,case_ids,kind,actor_id,author,note)
      select 1,n,n,array[n,n+10000],'ar_pending','00000000-0000-0000-0000-000000000001','Teste',''
      from generate_series(10,1010) n;
    analyze patient_units; analyze collection_cases; analyze installments; analyze payment_plans;
  `);
  const all = await list();
  assert.equal(all.length, previous.length + 1001);
  assert.ok(all.every((row, i) => i === 0 || row.id > all[i-1].id));
  console.log("Collection notices passed. Unit access, AR, late replies, per-title protest, rollback, revisions and 1000+ events.");
} finally {
  await db.close();
}
