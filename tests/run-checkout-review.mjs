// Synthetic data and PostgreSQL in memory. No network calls, real credentials or patients.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const mod = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(mod ? pathToFileURL(resolve(mod)).href : "@electric-sql/pglite");
const migrations = new URL("../supabase/migrations/", import.meta.url);
const file = process.env.LYVRA_CHECKOUT_MIGRATION ??
  (await readdir(migrations)).find(name => name.endsWith("_checkout_review.sql"));
assert.ok(file, "Migração _checkout_review.sql não encontrada");
const migration = await readFile(process.env.LYVRA_CHECKOUT_MIGRATION || new URL(file, migrations), "utf8");
const optimization = await readFile(new URL("20261223131136_checkout_changes_online.sql", migrations), "utf8");
const latestApply = optimization.slice(optimization.indexOf("create or replace function private.apply_checkout_window"));
const priority = await readFile(new URL("20261223132043_checkout_report_months.sql", migrations), "utf8");
const report = await readFile(process.env.LYVRA_REPORT_SQL || new URL("20261223132309_checkout_report.sql", migrations), "utf8");
const db = new PGlite();
const sql = async (expression, values = []) => (await db.query("select " + expression + " as result", values)).rows[0].result;
const admin = (command = "") => db.exec("reset role; " + command);
const service = () => admin("set role service_role");
const actor = n => "00000000-0000-0000-0000-00000000000" + n;
const login = n => admin(`set role authenticated; set request.jwt.claim.sub = '${actor(n)}'`);
const denied = promise => assert.rejects(promise, { code: "42501" });
const invalid = promise => assert.rejects(promise, { code: "22023" });
const unit = "sorocaba";
const other = "salto_de_pirapora";
const page = (code = null, offset = 0) => sql("public.get_checkout_review($1,$2)", [code, offset]);
const claim = (code = unit) => sql("public.claim_checkout_window($1)", [code]);
const apply = (job, rows, retry = 0) => sql("public.apply_checkout_window($1,$2,$3,$4)",
  [job.token, job.start, rows === null ? null : JSON.stringify(rows), retry]);
const record = (item, field, value) => sql("public.record_checkout_review($1,$2,$3,$4)",
  [item.id, item.revision, field, value]);
const key = randomBytes(32).toString("hex");
const receive = (rows, secret = key) => sql("public.receive_checkout_contracts($1,$2)", [secret, JSON.stringify(rows)]);
const digest = (business, patient) => createHash("sha256").update([key, business, patient].join(":")).digest("hex");
const find = async treatment => (await page()).items.find(item => item.treatment_id === treatment);
const expire = async () => {
  await admin("update private.checkout_windows set checked_at=now()-interval '2 days' where unit_id=1");
  await service();
  return claim();
};

try {
  await db.exec(await readFile(new URL("./fixtures/payment-reminder-due-day-schema.sql", import.meta.url), "utf8"));
  await db.exec(`
    grant usage on schema private to authenticated, service_role;
    alter table profiles add role text default 'membro', add operational_area text default 'financeiro';
    alter table private.clinicorp_sync_control add enabled boolean default true;
    create table private.clinicorp_sync_unit_limits(
      unit_id bigint primary key, reminder_source_reserved_until timestamptz, next_source_at timestamptz,
      consecutive_failures integer default 0
    );
    insert into private.clinicorp_sync_unit_limits(unit_id) values (1),(2);
    alter table clinicorp_payment_snapshot add posting_day date default (now() at time zone 'America/Sao_Paulo')::date,
      add last_seen_at timestamptz default now();
    insert into clinicorp_payment_snapshot(unit_id,clinicorp_patient_id,clinicorp_payment_id,due_date,amount,raw)
    select u,'900',i::text,current_date+30,1,jsonb_build_object('ReceiverBusinessId',u*100)
      from generate_series(1,2) u cross join generate_series(1,5) i;
  `);
  for (let i = 0; i < 2; i++) await db.exec("begin;\n" + migration + "\n" + latestApply + "\n" + priority + "\n" + report + "\ncommit;");
  const start = await sql("date_trunc('month',now() at time zone 'America/Sao_Paulo')::date::text");
  const draft = { patient: "81", business: "100", approved: start, name: "Paciente de teste", cents: 30001 };
  const rows = [
    { ...draft, treatment: "91", plan: "101", notes: "Entrada em conferência" },
    { ...draft, treatment: "92", plan: "102" },
    { ...draft, treatment: "93", plan: "103" },
    { ...draft, treatment: "94", plan: "104", patient: "82" },
  ];
  const doc = { key: digest("100", "81"), signed: true, at: "2025-02-01T12:00:00Z" };
  await admin(`
    -- One partial checkout, two unpaid future boletos with checkout, and one confirmed posting with no checkout.
    insert into clinicorp_payment_snapshot(unit_id,clinicorp_patient_id,clinicorp_payment_id,due_date,amount,
      payment_received,payment_confirmed,cancelled,source_presence,raw)
    select 1,patient,id::text,current_date+id,amount,id=14,id=14,id=15,
      case when id=16 then 'missing' else 'present' end,
      jsonb_strip_nulls(jsonb_build_object('ReceiverBusinessId',100,'TreatmentId',treatment,
        'PaymentHeaderId',case when id<>17 then 200+treatment end,
        'CheckOutDate',case when id<>14 then current_date::text end,
        'CancelInstallment',case when id=18 then 'X' end))
    from (values (11,'81',91,99.99),(12,'81',92,150.00),(13,'81',92,150.01),
                 (14,'82',94,300.01),(15,'81',91,300.01),(16,'81',91,300.01),
                 (17,'81',91,300.01),(18,'81',91,300.01),(19,'82',91,300.01))
      as f(id,patient,treatment,amount);
  `);
  const ledger = () => sql("(select jsonb_agg(s order by unit_id,clinicorp_payment_id) from clinicorp_payment_snapshot s)");
  const before = await ledger();

  await admin("set role anon");
  await denied(page());
  await denied(claim());
  await denied(receive([doc]));
  await login(3);
  await denied(page());
  await login(1);
  await denied(page(other));
  await denied(page("inactive_test"));
  await denied(claim());
  await denied(apply({ token: randomUUID(), start }, rows));
  await denied(receive([doc]));
  await denied(db.exec("select * from private.checkout_estimates"));
  assert.deepEqual((await page()).items, []);
  await admin("update private.clinicorp_sync_control set enabled=false");
  await service();
  assert.equal(await claim(), null);
  await admin(`update private.clinicorp_sync_control set enabled=true;
    update private.clinicorp_sync_unit_limits set reminder_source_reserved_until=now()+interval '5 minutes' where unit_id=1`);
  await service();
  assert.equal(await claim(), null);
  const second = await claim(other);
  assert.equal(second.business, "200");
  assert.equal(await apply(second, [{ ...rows[0], business: "200" }]), 1);
  await admin("update private.clinicorp_sync_unit_limits set reminder_source_reserved_until=null");
  await service();
  const current = await claim();
  assert.equal(current.start, start);
  assert.equal(current.business, "100");
  assert.equal(await claim(), null);
  await invalid(apply({ ...current, start: "2001-03-01" }, []));
  await invalid(apply(current, [{ ...rows[0], business: "200" }]));
  await invalid(apply(current, [{ ...rows[0], approved: "2001-03-01" }]));
  assert.equal(await apply(current, rows), rows.length);
  await invalid(apply(current, rows));
  await login(1);
  const list = await page();
  assert.equal(list.units.length, 1);
  assert.equal(list.units[0].since, start);
  assert.ok(list.units[0].updated_at);
  assert.equal(list.total, 3);
  assert.deepEqual(list.items.map(x => x.treatment_id).sort(), ["91", "93", "94"]);
  const partial = await find("91");
  assert.equal(partial.notes, rows[0].notes);
  assert.equal(partial.checkout_cents, 9999);
  assert.equal(partial.amount_cents, 30001);
  assert.equal(partial.stage, "review");
  assert.equal(partial.nezva_signed, null);
  assert.equal((await find("93")).checkout_cents, 0);
  assert.equal((await find("94")).checkout_cents, 0);
  assert.equal((await find("94")).notes, null);
  // Reconcile a named export without assigning the legacy header to an unrelated estimate.
  const salt = randomBytes(10).toString("hex");
  const line = (name) => {
    const k = createHash("sha256").update(salt + name).digest("hex");
    return { posted: start, paid: start, full_key: k, short_key: k };
  };
  const ingest = input => sql("private.import_checkout_report($1,$2,$3,$4)", [unit, start, salt, JSON.stringify(input)]);
  const entries = [line("teste"),line("antigo")];
  await denied(ingest(entries));
  await admin(`begin;
    alter table clinicorp_payment_snapshot add patient_name text;
    update clinicorp_payment_snapshot set posting_day='${start}', patient_name='TÉSTE',
      raw=raw||jsonb_build_object('TotalPostAmount',300.01,'CheckOutDate','${start}T14:00:00Z')
      where unit_id=1 and clinicorp_payment_id='11';
    insert into clinicorp_payment_snapshot(unit_id,clinicorp_payment_id,clinicorp_patient_id,patient_name,
      due_date,amount,posting_day,raw) values (1,'999','72','ANTIGO',current_date,10,'${start}',
      jsonb_build_object('ReceiverBusinessId',100,'PaymentHeaderId',415,'TotalPostAmount',100,
        'CheckOutDate','${start}T14:00:00Z','PaymentHeader',jsonb_build_object('IsPartialPayment','X',
          'PartialPayment','X','PartialPaymentHeaderId',415)));
    savepoint incomplete;`);
  await invalid(ingest([entries[0],line("inexistente")]));
  await db.exec("rollback to incomplete;");
  await invalid(ingest([entries[0],entries[0]]));
  await db.exec("rollback to incomplete;");
  assert.deepEqual(await ingest(entries), {linked:1,legacy:1,written:2});
  assert.deepEqual(await ingest(entries), {linked:1,legacy:1,written:0});
  await login(1);
  const tagged = (await page()).items.filter(x=>x.report_on===start);
  assert.equal(tagged.length, 2);
  assert.equal(tagged.filter(x=>!x.estimate_found).length, 1);
  assert.ok(tagged.every(x=>x.stage==="open" && x.posted_on===start && x.paid_on===start));
  assert.equal(tagged.find(x=>!x.estimate_found).notes,null);
  await admin("rollback;");
  await login(1);
  await invalid(record(partial, "contract", "paid"));
  await invalid(record(partial, "notes", "changed"));
  await login(2);
  await denied(record(partial, "stage", "open"));
  assert.equal((await page(other)).items[0].checkout_cents, 0);
  await login(1);
  await record(partial, "stage", "open");
  await assert.rejects(record(partial, "stage", "closed"), { code: "40001" });
  const open = await find("91");
  assert.equal(open.revision, partial.revision + 1);
  await record(open, "stage", "open");
  await record(open, "contract", "pending");
  const marked = await find("91");
  assert.equal(marked.revision, open.revision + 1);
  assert.equal(marked.stage, "open");
  assert.equal(marked.contract, "pending");
  await admin();
  assert.equal(await sql("(select count(*)::int from private.checkout_events where actor=$1 and estimate_id=$2)",
    [actor(1), marked.id]), 2);
  assert.deepEqual(await ledger(), before);
  await service();
  await denied(receive([doc]));
  await admin();
  await db.query("insert into private.checkout_contract_auth(token_sha256) values(sha256(convert_to($1,'UTF8')))", [key]);
  await service();
  await denied(receive([doc], randomBytes(32).toString("hex")));
  await invalid(receive([{ ...doc, signed: "true" }]));
  assert.equal(await receive([{ ...doc, key: digest("100", "999") }]), 0);
  assert.equal(await receive([doc]), 1);
  assert.equal(await receive([{ ...doc, signed: false, at: "2025-01-01T12:00:00Z" }]), 0);
  await login(1);
  const signed = await find("91");
  assert.equal(signed.nezva_signed, true);
  assert.equal(signed.contract, "pending");
  assert.equal((await find("93")).contract, "unknown");
  assert.equal((await find("93")).nezva_signed, true);
  assert.equal((await find("94")).nezva_signed, null);
  await login(2);
  assert.equal((await find("91")).nezva_signed, null);
  await service();
  assert.equal(await receive([{ ...doc, signed: false, at: "2025-03-01T12:00:00Z" }]), 1);
  await login(1);
  const afterDoc = await find("91");
  assert.equal(afterDoc.nezva_signed, false);
  assert.equal(Date.parse(afterDoc.nezva_at), Date.parse("2025-03-01T12:00:00Z"));
  assert.equal(afterDoc.contract, "pending");
  assert.equal(afterDoc.revision, marked.revision);

  // Refresh the same month, preserve review history, remove an estimate no longer approved.
  const repeat = await expire();
  await invalid(apply(repeat, []));
  assert.equal(await apply(repeat, rows.slice(0, 3)), 3);
  await login(1);
  assert.equal((await page()).total, 2);
  assert.deepEqual(await find("91"), afterDoc);
  await denied(record(list.items.find(x => x.treatment_id === "94"), "stage", "open"));
  const revised = await expire();
  assert.equal(await apply(revised, [{ ...rows[0], cents: 35001 }, ...rows.slice(1)]), 4);
  await login(1);
  assert.equal((await find("91")).stage, "review");
  await assert.rejects(record(marked, "contract", "signed"), { code: "40001" });
  await admin(`update clinicorp_payment_snapshot set amount=350.01,last_seen_at=now() where unit_id=1 and clinicorp_payment_id='11'`);
  await service();
  const prior = await claim();
  assert.ok(prior.start < start);
  // Backfilling a superseded plan must not double-count the same treatment.
  assert.equal(await apply(prior, [{ ...rows[2], approved: prior.start, plan: "203" }]), 1);
  await login(1);
  assert.equal(await find("91"), undefined);
  assert.equal((await find("93")).approved_on, start);
  assert.equal((await page()).total, 2);
  await denied(record(marked, "stage", "open"));
  await service();
  assert.equal(await apply(await claim(), null, 300), -1);
  assert.equal(await claim(), null);
  await login(1);
  assert.equal((await page()).units[0].last_error, true);
  assert.equal((await page()).total, 2);

  await admin(`update profiles set role='suporte' where user_id='${actor(1)}'`);
  await login(1);
  await denied(page());
  await admin(`update profiles set role='ceo',operational_area='support' where user_id='${actor(1)}'`);
  await login(1);
  await denied(page());
  await admin(`update profiles set operational_area=null where user_id='${actor(1)}';
    insert into profile_units values ('${actor(1)}',2)`);
  await login(1);
  assert.equal((await page()).total, 3);
  await admin(`update profiles set role='gestora' where user_id='${actor(1)}';
    insert into private.checkout_estimates(unit_id,patient,treatment,plan,patient_name,approved_on,amount_cents)
    select 1,'85',n::text,n::text,'Teste',current_date,500 from generate_series(1000,1250) n`);
  await login(1);
  const a = await page(unit);
  const b = await page(unit, 250);
  assert.equal(a.items.length, 250);
  assert.equal(b.items.length, 3);
  assert.equal(new Set([...a.items, ...b.items].map(i => i.id)).size, a.total);
  console.log("Checkout review passed. Access, leases, source checks, partial amounts, future boletos, refresh, revisions, NEZVA and pagination.");
} finally {
  await db.close();
}
