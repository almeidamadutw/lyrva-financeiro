// Isolated Postgres. Uses only synthetic fixtures and a no-op scheduler.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const entry = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(entry ? pathToFileURL(entry).href : "@electric-sql/pglite");
const db = new PGlite();
const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
const scalar = async (query, args = []) => Object.values((await db.query(query, args)).rows[0])[0];
const admin = (cmd = "") => db.exec("reset role; " + cmd);
const subject = "10000000-0000-4000-8000-000000000001";
const session = "20000000-0000-4000-8000-000000000002";
const token = "a".repeat(64);
const ticket = "b".repeat(64);
const read = (args = [subject, session, token]) => scalar(
  "select public.get_sorocaba_payables_beta($1,$2,$3)", args,
);
const denied = { code: "42501" };
const seedRunning = () => admin(`
  update private.sorocaba_xlsx_state set enabled=true,latest='running',
    day=(now() at time zone 'America/Sao_Paulo')::date, requested_at=now(), completed_at=null,
    next_try=now()+interval '55 minutes', expires_at=now()+interval '8 minutes',
    ticket_hash=sha256(convert_to('${ticket}','UTF8'));
  set role service_role;
`);
const finish = data => scalar("select public.finish_sorocaba_xlsx($1,$2)", [ticket, JSON.stringify(data)]);
const expectErrorAfter = async (change, error) => {
  await admin("begin; " + change + "; set role service_role");
  try {
    await assert.rejects(read(), error);
  } finally {
    await db.exec("rollback");
  }
};

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema private;
    grant usage on schema private to anon, authenticated, service_role;
    create schema cron;
    create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text, username text default current_user);
    create function cron.schedule(text,text,text) returns bigint language sql as $$
      insert into cron.job(jobname,schedule,command) values ($1,$2,$3) returning jobid
    $$;
    create function cron.alter_job(job_id bigint,schedule text) returns void language sql as $$
      update cron.job set schedule=$2 where jobid=$1
    $$;
    create schema auth;
    create table auth.sessions(id uuid primary key, user_id uuid, not_after timestamptz);
    create table public.profiles(user_id uuid primary key, is_active boolean, role text, operational_area text);
    create table public.units(id integer primary key, code text unique, is_active boolean);
    create table public.profile_units(user_id uuid, unit_id integer);
    insert into auth.sessions values ('${session}','${subject}',null);
    insert into public.profiles values ('${subject}',true,'suporte','support');
    insert into public.units values (1,'sorocaba',true),(2,'salto_de_pirapora',true);
    insert into public.profile_units values ('${subject}',1),('${subject}',2);
    set timezone='Pacific/Kiritimati';
  `);
  // Reuse the real Hub session schema and its active-unit resolver.
  const hub = await migration("20261208133500_lyvra_hub_session");
  await db.exec(hub.split("create or replace function public.lyvra_hub_validate_identity(")[0]);
  await db.exec(await migration("20261228161641_sorocaba_xlsx_worker"));
  const beta = await migration("20261228175623_sorocaba_payables_beta");
  await db.exec(beta);
  const support = await migration("20261228180939_sorocaba_beta_hub_support");
  await db.exec(support);
  await db.exec(support);
  await db.exec(await migration("20261229132340_sorocaba_xlsx_auto_recovery"));
  await db.exec(`
    insert into private.lyvra_hub_sessions values (
      '${session}','${token}',repeat('x',50),gen_random_uuid(),'${subject}',
      'suporte','support',array['salto_de_pirapora','sorocaba'],now()+interval '1 hour',
      now()+interval '75 seconds',null
    );
  `);

  for (const role of ["anon", "authenticated", "service_role"]) {
    await admin(`set role ${role}`);
    for (const table of ["sorocaba_xlsx_state", "sorocaba_xlsx_reports", "lyvra_hub_sessions"]) {
      await assert.rejects(db.query(`select * from private.${table}`), denied);
      await assert.rejects(db.query(`delete from private.${table} where false`), denied);
    }
    if (role !== "service_role") await assert.rejects(read(), denied);
  }
  for (const args of [
    [session, session, token], [subject, subject, token], [subject, session, ticket],
    [null, session, token], [subject, null, token], [subject, session, null],
  ]) await assert.rejects(read(args), denied);
  for (const change of [
    "update private.lyvra_hub_sessions set revoked_at=now()",
    "update private.lyvra_hub_sessions set expires_at=now()",
    "update private.lyvra_hub_sessions set lease_until=now()",
    "update auth.sessions set not_after=now()",
    "update auth.sessions set user_id=gen_random_uuid()",
    "delete from auth.sessions",
    "update public.profiles set is_active=false",
    "update public.profiles set role='membro'",
    "update public.profiles set operational_area='financeiro'",
    "update public.units set is_active=false where code='sorocaba'",
    "delete from public.profile_units where unit_id=2",
    `delete from public.profile_units;
     update private.lyvra_hub_sessions set units=array[]::text[]`,
  ]) await expectErrorAfter(change, denied);

  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const period = today.slice(0, 7) + "-01";
  const blank = {
    unit: "sorocaba", today, period, enabled: false, latest: "disabled",
    requestedAt: null, completedAt: null, lastSuccess: null, nextTry: null, report: null,
  };
  await admin(`
    insert into private.sorocaba_xlsx_reports values
      (date '${period}' - interval '1 month',now()-interval '1 month','[{"account":"previous"}]',1,0,1,0,1);
    set role service_role;
  `);
  assert.deepEqual(await read(), blank);

  // Real worker validation, duplicate rows, missing suppliers and paid totals.
  const item = {account:"Teste", supplier:null, category:"Materiais", due:today, cents:150, kind:"variable"};
  const items = [...Array(12).fill(item), {...item, supplier:"Fornecedor teste", cents:250, kind:"fixed"}];
  const data = {items, openCents:2050, paidCents:300, totalCents:2350, paidCount:1, missingSuppliers:12};
  await seedRunning();
  assert.equal(await finish(data), true);
  await db.exec("begin read only");
  const success = await read();
  await db.exec("commit");
  const {requestedAt, completedAt, lastSuccess, nextTry, report:{capturedAt}} = success;
  for (const value of [requestedAt, completedAt, lastSuccess, nextTry, capturedAt]) {
    assert.ok(Number.isFinite(Date.parse(value)));
  }
  assert.equal(Date.parse(nextTry) - Date.parse(requestedAt), 55 * 60000);
  assert.equal(completedAt, lastSuccess);
  assert.deepEqual(success, {
    ...blank, enabled:true, latest:"success", requestedAt, completedAt, lastSuccess, nextTry,
    report:{...data, period, capturedAt},
  });

  // Waiting for the database must not expose the internal backoff counters,
  // auth material or history through the beta, or replace the valid report.
  await admin(`
    begin;
    update private.sorocaba_xlsx_state set latest='queued', requested_at=clock_timestamp(),
      failures=2, startup_failures=3;
    select private.end_sorocaba_xlsx('unavailable');
    set role service_role;
  `);
  const recovering = await read();
  assert.deepEqual(Object.keys(recovering).sort(), Object.keys(success).sort());
  assert.equal(recovering.latest, "unavailable");
  assert.equal(recovering.enabled, true);
  assert.equal(recovering.lastSuccess, lastSuccess);
  assert.deepEqual(recovering.report, success.report);
  await db.exec("rollback");

  // Hub support may have an operational profile for another unit. Its scope
  // must be unchanged. A direct browser query still has no execution rights.
  await admin(`
    delete from public.profile_units where unit_id=1;
    update public.profiles set role='membro',operational_area='invoices';
    update private.lyvra_hub_sessions set role='membro',area='invoices',units=array['salto_de_pirapora'];
    set role authenticated;
  `);
  await assert.rejects(read(), denied);
  await admin('set role service_role');
  assert.deepEqual(await read(), success);
  await expectErrorAfter("update public.units set is_active=false where code='sorocaba'", denied);
  await expectErrorAfter("update public.units set is_active=false where code='salto_de_pirapora'", denied);
  await expectErrorAfter("update private.lyvra_hub_sessions set revoked_at=now()", denied);
  await seedRunning();
  const running = await read();
  assert.equal(running.latest, "running");
  assert.equal(running.completedAt, null);
  assert.deepEqual(running.report, success.report);
  assert.equal(await finish({error:"login_required"}), true);
  const failed = await read();
  assert.equal(failed.enabled, false);
  assert.equal(failed.latest, "login_required");
  assert.equal(failed.lastSuccess, lastSuccess);
  assert.deepEqual(failed.report, success.report);
  await admin("update private.sorocaba_xlsx_state set latest='internal detail'; set role service_role");
  assert.deepEqual(await read(), {...failed, latest:"unavailable"});

  for (const assignment of [
    "missing_suppliers=11",
    "items=jsonb_set(items,'{0,unexpected}','true')",
    "items=jsonb_set(items,'{0,cents}','1')",
  ]) {
    await expectErrorAfter(`update private.sorocaba_xlsx_reports set ${assignment} where period='${period}'`,
      {code:"22023"});
  }
  console.log("Sorocaba beta SQL OK: grants, sessão, escopo, mês, captura, falha, fornecedores e integridade.");
} finally {
  await db.close();
}
