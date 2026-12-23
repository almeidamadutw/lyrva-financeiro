// Isolated synthetic PostgreSQL. No messages, real profiles or external services.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const path = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : "@electric-sql/pglite");
const db = new PGlite();
const migrations = new URL("../supabase/migrations/", import.meta.url);
const read = file => readFile(new URL(file, migrations), "utf8");
const actor = n => "00000000-0000-0000-0000-00000000000" + n;
const login = n => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${actor(n)}'`);
const clock = time => db.exec(`set test.clock='${time}'`);
const dec = "2026-12-01", jan = "2027-01-01", sor = "sorocaba", sal = "salto_de_pirapora";
const change = { day:"2026-12-23", key:"payables", done:true, version:0 };
const denied = {code:"42501"}, invalid = {code:"22023"}, conflict = {code:"40001"};
const scalar = async (sql,args=[]) => Object.values((await db.query(sql,args)).rows[0])[0];
const routines = (month=dec,unit=null,event=null) =>
  scalar("select public.finance_routines($1,$2,$3)",[month,unit,event===null ? null : JSON.stringify(event)]);
const mark = event => routines(dec,sor,event);
const daily = ["payables","receivables","collections","history"];
const keys = (unit,day) => unit.items.filter(row=>row.day===day).map(row=>row.key);

async function install(file,name) {
  const source = await read(file);
  const start = source.indexOf("create or replace function private."+name+"(");
  const end = source.indexOf("$$;",start);
  assert.ok(start>=0 && end>start,name);
  await db.exec(source.slice(start,end+3));
}

try {
  await db.exec(await readFile(new URL("./fixtures/payment-reminder-due-day-schema.sql",import.meta.url),"utf8"));
  await db.exec(`
    grant usage on schema private to authenticated,service_role;
    drop function private.has_unit_access(bigint);
    alter table profiles add role text default 'membro', add operational_area text default 'financeiro',
      add full_name text default 'Financeiro de teste';
    insert into profiles values
      ('${actor(4)}',true,'gestora','management','Gestão de teste'),
      ('${actor(5)}',true,'ceo','management','Direção de teste'),
      ('${actor(6)}',true,'suporte','support','Suporte de teste'),
      ('${actor(7)}',true,'membro','none','Outra área'),
      ('${actor(8)}',true,'gestora','support','Suporte de teste'),
      ('${actor(9)}',true,'membro','financeiro','Sem vínculo');
    insert into profile_units values ('${actor(4)}',1),('${actor(5)}',1),('${actor(5)}',2),('${actor(5)}',3),
      ('${actor(6)}',1),('${actor(7)}',1),('${actor(8)}',1);
    select private.test_create_reminder_installment(1,'2026-12-23');
  `);
  await install("20260915143000_separate_operational_areas_and_support_access.sql","has_unit_access");
  await install("20261223130754_checkout_review.sql","checkout_units");
  await install("20260910174223_schedule_collection_after_three_business_days.sql","add_business_days");
  const file = (await readdir(migrations)).find(name=>name.endsWith("_finance_routines.sql"));
  const sql = await read(file);
  await db.exec(sql);
  await db.exec(sql);
  // Freeze time only in this in-memory copy, including the Brazilian day boundary.
  const fixed = sql.replace("clock_timestamp()", "current_setting('test.clock')::timestamptz");
  assert.notEqual(fixed,sql);
  await db.exec(fixed);
  await clock("2026-12-23 02:59:59Z");
  for (const role of ["anon","service_role","authenticated"]) {
    await db.exec("reset role; set role "+role);
    await assert.rejects(routines(),denied);
    await assert.rejects(scalar("select * from private.finance_routine_events"),denied);
  }
  for (const n of [3,6,7,8,9]) {
    await login(n);
    await assert.rejects(routines(),denied);
    await assert.rejects(mark(change),denied);
  }
  await login(1);
  await assert.rejects(mark(change),invalid);
  await clock("2026-12-23 03:00:00Z");
  for (const month of [null,"2026-11-01","2026-12-02",jan,"infinity","-infinity"]) {
    await assert.rejects(routines(month),invalid);
  }
  for (const unit of [sal,"","todas","unknown"]) {
    await assert.rejects(routines(dec,unit),denied);
    await assert.rejects(routines(dec,unit,change),denied);
  }
  const initial = await scalar("select public.finance_routines($1)",[dec]);
  assert.deepEqual(initial,await routines());
  assert.equal(initial.today,"2026-12-23");
  assert.equal(initial.month,dec);
  assert.equal(initial.units.length,1);
  const [unit] = initial.units;
  assert.deepEqual([unit.id,unit.code,unit.name,unit.firstBusiness,unit.history],[1,sor,"Unidade de teste A",dec,[]]);
  assert.equal(unit.items.length,40);
  assert.deepEqual(unit.items[0],{...change,done:false,at:null,actor:null});
  assert.deepEqual(keys(unit,"2026-12-22"),[]);
  assert.deepEqual(keys(unit,"2026-12-25"),[...daily,"weekly_results"]);
  assert.deepEqual(keys(unit,"2026-12-27"),daily);
  assert.deepEqual(keys(unit,"2026-12-28"),[...daily,"weekly_review","week_ahead"]);
  assert.deepEqual(keys(unit,"2026-12-31"),[...daily,"closing"]);

  await assert.rejects(routines(dec,null,change),invalid);
  for (const event of [{},[],true,"x", {...change,actor:"Impostor"},{...change,at:"2026-12-01"},
    ...["2026-12-22","2026-12-24","2026-12-32","2026-12-1",jan,null].map(day=>({...change,day})),
    ...["opening","weekly_results","weekly_review","closing","other",null].map(key=>({...change,key})),
    ...[null,undefined,0,"true"].map(done=>({...change,done})),
    ...[null,undefined,"0",1.5,-1,2147483648].map(version=>({...change,version}))]) {
    await assert.rejects(mark(event),invalid);
  }
  await assert.rejects(mark({...change,done:false}),conflict);
  const first = (await mark(change)).units[0];
  assert.deepEqual(first.items[0],{...change,version:1,actor:"Financeiro de teste",at:"2026-12-23T03:00:00+00:00"});
  assert.deepEqual(first.history,[first.items[0]]);
  await assert.rejects(mark(change),conflict);
  await assert.rejects(mark({...change,version:1}),conflict);
  await assert.rejects(mark({...change,done:false,version:3}),conflict);
  await assert.rejects(db.exec("delete from private.finance_routine_events"),denied);
  await db.exec("reset role");
  for (const command of ["update private.finance_routine_events set actor_name='X'",
    "delete from private.finance_routine_events","truncate private.finance_routine_events"]) {
    await assert.rejects(db.exec(command),denied);
  }
  await db.exec(fixed);
  await db.exec(`update profiles set full_name='Novo nome' where user_id='${actor(1)}'`);
  await login(4);
  await clock("2027-01-01 02:59:59Z");
  await assert.rejects(routines(jan),invalid);
  const second = (await mark({...change,version:1,done:false})).units[0];
  assert.deepEqual(second.history,[{...change,version:2,done:false,actor:"Gestão de teste",at:"2027-01-01T02:59:59+00:00"},first.items[0]]);
  assert.deepEqual(second.items[0],second.history[0]);
  await assert.rejects(mark(change),conflict);
  await mark({...change,key:"closing",day:"2026-12-31"});
  await login(2);
  assert.deepEqual((await routines()).units[0].history,[]);
  await routines(dec,sal,change);
  await login(5);
  assert.deepEqual((await routines()).units.map(u=>[u.code,u.history.length]),[[sor,3],[sal,1]]);
  await assert.rejects(routines(dec,"other_test"),denied);
  await assert.rejects(routines(dec,null,change),invalid);
  await clock("2027-01-01 03:00:00Z");
  const january = (await routines(jan,sal)).units[0];
  assert.deepEqual(january.history,[]);
  assert.equal(january.firstBusiness,"2027-01-04");
  assert.deepEqual(keys(january,jan),[...daily,"weekly_results"]);
  assert.deepEqual(keys(january,january.firstBusiness),[...daily,"weekly_review","week_ahead","opening","monthly_outlook","report"]);
  assert.deepEqual(keys(january,"2027-01-31"),[...daily,"closing"]);
  const opening = {...change,day:january.firstBusiness,key:"opening"};
  await assert.rejects(routines(jan,sal,opening),invalid);
  await assert.rejects(routines(jan,sal,change),invalid);
  await clock("2027-01-04 03:00:00Z");
  assert.equal((await routines(jan,sal,opening)).units[0].history[0].actor,"Direção de teste");
  assert.equal((await mark({...change,version:2})).units[0].items[0].version,3);

  await clock("2037-11-03 03:00:00Z");
  for (const [month,firstDay] of [["2027-08-01","2027-08-02"],["2028-05-01","2028-05-02"],["2037-11-01","2037-11-03"]]) {
    assert.equal((await routines(month,sal)).units[0].firstBusiness,firstDay);
  }
  assert.deepEqual(keys((await routines("2028-02-01",sor)).units[0],"2028-02-29"),[...daily,"closing"]);
  for (const area of ["reminders","collections","invoices"]) {
    await db.exec(`reset role; update profiles set operational_area='${area}' where user_id='${actor(1)}'`);
    await login(1);
    assert.equal((await routines()).units[0].code,sor);
  }
  await db.exec("reset role; update units set is_active=false where id=1");
  await login(1);
  await assert.rejects(routines(),denied);
  await db.exec("reset role");
  assert.equal(await scalar("select count(*)::int from private.finance_routine_events"),6);
  assert.equal(await scalar("select count(*)::int from installments where status='pending' and paid_amount=0"),1);
  assert.equal(await scalar("select count(*)::int from message_events"),0);
  assert.equal(await scalar("select count(*)::int from financial_tasks"),0);
  console.log("LYVRA • Rotinas financeiras verificadas em PostgreSQL isolado.");
} finally {
  await db.close();
}
