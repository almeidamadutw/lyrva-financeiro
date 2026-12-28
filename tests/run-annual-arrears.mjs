// Synthetic PostgreSQL only. Neither an API key nor a running Clinicorp is used.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : "@electric-sql/pglite");
const db = new PGlite();
const migrations = new URL("../supabase/migrations/", import.meta.url);
const actor = n => "00000000-0000-0000-0000-00000000000" + n;
const login = n => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${actor(n)}';`);
const setup = sql => db.exec(`reset role; ${sql}; set role authenticated;`);
const observe = (day, save = false) => setup(`set test.clock='${day}-03'${save ? "; select private.capture_annual_arrears()" : ""}`);
const read = async year => (await db.query("select public.annual_arrears($1) as report", [year])).rows[0].report;
const denied = promise => assert.rejects(promise, {code:"42501"});
const money = ["openingCents","newCents","recoveredCents","renegotiatedCents","discountCents","cancelledCents","adjustmentCents","closingCents"];
const amounts = row => money.map(k => row[k]);
const jan = async () => (await read(2027)).units[0].months[0];

async function install(file, ...functions) {
  const source = await readFile(new URL(file + ".sql", migrations), "utf8");
  for (const name of functions) {
    const pattern = new RegExp(String.raw`create (?:or replace )?function private\.${name}\([\s\S]*?\bas (\$\w*\$)[\s\S]*?\1;`, "i");
    const body = source.match(pattern)?.[0];
    assert.ok(body, name);
    await db.exec(body);
  }
}

try {
  await db.exec(await readFile(new URL("./fixtures/payment-reminder-due-day-schema.sql", import.meta.url), "utf8"));
  await db.exec(`
    grant usage on schema private to authenticated,service_role;
    drop function private.has_unit_access(bigint);
    alter table public.profiles add role text default 'gestora',add operational_area text default 'management';
    insert into profiles values ('${actor(4)}',true,'membro','financeiro'),
      ('${actor(5)}',true,'suporte','support'),('${actor(6)}',true,'ceo','management'),
      ('${actor(7)}',true,'gestora','support'),('${actor(8)}',true,'gestora','management');
    insert into profile_units values ('${actor(4)}',1),('${actor(5)}',1),('${actor(6)}',1),('${actor(6)}',2),('${actor(7)}',1);
    alter table public.collection_cases add patient_unit_id bigint;
    create table public.payments(unit_id bigint,installment_id bigint,clinicorp_payment_id text,amount numeric,
      source text,status text,reversed_at timestamptz);
    create table private.ra_records(id text primary key,unit_id bigint,phase text,day date,offered numeric,
      original numeric,patient_key text,origin_ids text[]);
    create table private.ra_claims(unit_id bigint,title text,agreement text,primary key(unit_id,title));
    create schema cron;
    create table cron.jobs(name text primary key, schedule text, command text);
    create function cron.schedule(text,text,text) returns bigint language sql as $$
      insert into cron.jobs values ($1,$2,$3) returning 1::bigint
    $$;
    set test.clock='2026-12-28 11:00-03';
    update private.clinicorp_sync_control set seeded_at='2026-01-01';
    create function private.add_title(n int, d date, u int default 1) returns void language plpgsql as $$
    begin
      perform private.test_create_reminder_installment(n,d,u);
      insert into collection_cases(id,unit_id,installment_id,status,patient_unit_id) values(n,u,n,'open',n);
      update public.clinicorp_payment_snapshot set source_presence_checked_at='2026-12-28'
        where unit_id=u and clinicorp_payment_id='installment-'||n;
    end; $$;
    select private.add_title(n,'2026-11-01') from generate_series(10,19) n;
    update payment_plans set patient_unit_id=16 where id=17;
    update collection_cases set patient_unit_id=16 where id=17;
    update clinicorp_payment_snapshot set clinicorp_patient_id='patient-16' where clinicorp_payment_id='installment-17';
    select private.add_title(20,'2026-12-31'), private.add_title(21,'2027-01-15'), private.add_title(31,'2026-12-20',2);
    select private.add_title(90,'2026-11-10'), private.add_title(91,'2026-11-10');
    update payment_plans set payment_method='pix' where id=90;
    update clinicorp_payment_snapshot set payment_form='pix' where clinicorp_payment_id='installment-90';
    update clinicorp_payment_snapshot set source_presence='missing' where clinicorp_payment_id='installment-91';
  `);
  await install("20260902132434_initial_lyrva_schema","current_user_role");
  await install("20260915143000_separate_operational_areas_and_support_access","has_unit_access","can_view_management_data");
  await install("20260915144500_enforce_operational_area_permissions","current_user_operational_area");
  await install("20261015130841_durable_clinicorp_sync_queue","clinicorp_posting_day");
  await install("20261019170000_use_clinicorp_installment_payment_form","clinicorp_verified_open_boleto_installment");
  await install("20261222163300_renegotiation_tracking","ra_allowed");
  await install("20261223130754_checkout_review","checkout_units");

  // Replace the wall clock only in the isolated database. No backdate argument
  // is available in the real RPC or the scheduler function.
  const file = (await readdir(migrations)).find(name => name.endsWith("_annual_arrears.sql"));
  const sql = await readFile(new URL(file,migrations),"utf8");
  await db.exec(sql.replaceAll("statement_timestamp()", "current_setting('test.clock')::timestamptz"));
  assert.equal((await db.query("select count(*)::int as n from cron.jobs")).rows[0].n,1);
  assert.equal((await db.query("select count(*)::int as n from private.annual_arrears_periods")).rows[0].n,2);
  for (const role of ["anon","service_role"]) {
    await db.exec(`reset role; set role ${role}`);
    await denied(read(2026));
  }
  for (const n of [3,4,5,7,8]) {
    await login(n);
    await denied(read(2026));
  }
  await login(1);
  await denied(db.query("select * from private.annual_arrears_periods"));
  await denied(db.query("select private.capture_annual_arrears()"));
  await denied(db.query("select private.arrears_measure(2)"));
  for (const y of [null,2025,2028]) await assert.rejects(read(y), {code:"22023"});
  const dec = await read(2026);
  assert.deepEqual(dec.units.map(u=>u.code),["sorocaba"]);
  assert.equal(dec.units[0].months.length,12);
  assert.ok(dec.units[0].months.slice(0,11).every(m=>m.state==="missing" && amounts(m).every(x=>x===null)));
  const base = dec.units[0].months[11];
  assert.equal(base.state,"partial");
  assert.equal(base.unverified,1);
  assert.deepEqual(amounts(base),[null,null,null,null,null,null,null,100000]);
  assert.ok((await read(2027)).units[0].months.every(m=>m.state==="future" && m.asOf===null && amounts(m).every(x=>x===null)));
  await login(2);
  assert.deepEqual((await read(2026)).units.map(u=>u.code),["salto_de_pirapora"]);
  await login(6);
  await observe("2026-12-31 23:59",true);
  const previous = await read(2026);
  assert.deepEqual(previous.units.map(u=>u.code),["sorocaba","salto_de_pirapora"]);
  assert.equal(previous.today,"2026-12-31");
  await observe("2027-01-01 00:00",true);
  assert.equal((await jan()).state,"live");
  assert.deepEqual(amounts(await jan()),[100000,10000,0,0,0,0,0,110000]);
  assert.equal((await read(2027)).units[1].months[0].openingCents,10000);
  await observe("2027-01-15 11:15",true);
  assert.equal((await jan()).newCents,10000);
  await observe("2027-01-16 11:15",true);
  assert.equal((await jan()).newCents,20000);
  await setup(`
    update collection_cases set status='closed' where id in (10,11,12,13,14,15,16,17,20);
    update clinicorp_payment_snapshot set payment_received=true,payment_confirmed=true,
      raw='{"ReceivedDate":"2027-01-17","ExternalStatus":"PAID"}'
      where clinicorp_payment_id in ('installment-10','installment-13','installment-14','installment-20');
    update clinicorp_payment_snapshot set payment_received=false where clinicorp_payment_id='installment-14';
    update clinicorp_payment_snapshot set cancelled=true where clinicorp_payment_id in ('installment-11','installment-12');
    update clinicorp_payment_snapshot set amount=115.25 where clinicorp_payment_id='installment-18';
    update installments set expected_amount=115.25 where id=18;
    insert into payments values (1,13,'installment-13',100,'clinicorp','refunded',null);
    insert into private.ra_records values ('closed',1,'closed','2027-01-17',70,100,'patient-12','{installment-12}'),
      ('proposal',1,'negotiating','2027-01-17',30,100,'patient-15','{installment-15}'),
      ('group',1,'closed','2027-01-17',130,200,'patient-16','{installment-16,installment-17}');
    insert into private.ra_claims values (1,'installment-12','closed'),(1,'installment-15','proposal'),
      (1,'installment-16','group'),(1,'installment-17','group');
    select private.add_title(22,'2026-08-18');
  `);
  await observe("2027-01-17 11:00",true);
  const reconciled = [100000,20000,20000,20000,10000,10000,-18475,41525];
  assert.deepEqual(amounts(await jan()),reconciled);
  await observe("2027-01-18 11:00",true);
  assert.deepEqual(amounts(await jan()),reconciled);
  assert.ok((await jan()).warning);
  assert.doesNotMatch(JSON.stringify(await read(2027)),/installment-|patient-|Paciente fictício|owner|5511999|raw|stock|seen/);
  // A reappearing original removes the previous recovery. Unconfirmed money,
  // cross-month and pre-due dates, and conflicting IDs never count.
  await setup(`update collection_cases set status='open' where id=20;
    update clinicorp_payment_snapshot set payment_confirmed=false,payment_received=false,raw='{}' where clinicorp_payment_id='installment-20';`);
  await observe("2027-01-19 11:00",true);
  assert.equal((await jan()).recoveredCents,10000);
  assert.equal((await jan()).newCents,20000);
  await setup(`update clinicorp_payment_snapshot set raw='{"ReceivedDate":"2026-12-31"}' where clinicorp_payment_id='installment-10'`);
  assert.equal((await jan()).recoveredCents,0);
  await setup(`update clinicorp_payment_snapshot set raw='{"ReceivedDate":"2027-01-17"}',clinicorp_patient_id='other' where clinicorp_payment_id='installment-10'`);
  assert.equal((await jan()).recoveredCents,0);
  await setup(`update clinicorp_payment_snapshot set clinicorp_patient_id='patient-10' where clinicorp_payment_id='installment-10'`);
  await observe("2027-01-31 23:49",true);
  const finalJan = await jan();
  await observe("2027-02-01 00:01",true);
  await setup("update collection_cases set status='closed' where id=19");
  const feb = (await read(2027)).units[0].months;
  assert.equal(feb[0].state,"closed");
  assert.deepEqual(amounts(feb[0]),amounts(finalJan));
  assert.equal(feb[1].openingCents,finalJan.closingCents);
  assert.equal(feb[1].adjustmentCents,-10000);
  assert.equal(feb[1].recoveredCents,0);
  await observe("2027-02-28 23:44",true);
  await observe("2027-03-01 00:01",true);
  const gap = (await read(2027)).units[0].months;
  assert.equal(gap[1].state,"missing");
  assert.equal(gap[2].state,"partial");
  assert.equal(gap[2].openingCents,null);
  assert.ok(gap[1].warning);
  await setup("select private.add_title(32,'2027-04-01',2); update clinicorp_payment_snapshot set source_presence='missing' where clinicorp_payment_id='installment-31'");
  assert.equal((await read(2027)).units[1].months[2].state,"missing");
  await setup("update clinicorp_payment_snapshot set source_presence='missing' where unit_id=2");
  const missing = (await read(2027)).units[1].months[2];
  assert.equal(missing.state,"missing");
  assert.equal(missing.closingCents,null);
  await setup("update units set is_active=false where id=2");
  assert.equal((await read(2027)).units.length,1);
  console.log("OK annual arrears: permissions, scope, SP year boundary, evidence, reconciliation, gaps, privacy");
} finally {
  await db.close();
}
