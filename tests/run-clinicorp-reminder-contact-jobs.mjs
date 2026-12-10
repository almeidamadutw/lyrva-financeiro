// Isolated database regression. The cron and HTTP fixtures never leave this process.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : "@electric-sql/pglite");
const db = new PGlite();
const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const query = async (sql, args = []) => (await db.query(sql, args)).rows;
const migrations = await readdir(new URL("../supabase/migrations/", import.meta.url));
const migrationName = migrations.find(name => name.endsWith("_clinicorp_patient_reminder_contacts.sql"));
assert.ok(migrationName);

try {
  await db.exec(await read("tests/fixtures/payment-reminder-due-day-schema.sql"));
  await db.exec(`
    alter table public.patients add column archived_at timestamptz, add column updated_at timestamptz default now();
    alter table private.clinicorp_sync_control add column enabled boolean default true,
      add column claims bigint default 0, add column last_unit_id bigint;
    create table private.clinicorp_sync_unit_limits (unit_id bigint primary key, next_source_at timestamptz default '-infinity', updated_at timestamptz default now());
    create table private.clinicorp_sync_days (id bigint primary key, unit_id bigint, posting_day date, status text, phase text, next_attempt_at timestamptz, last_success_at timestamptz, lease_until timestamptz, lease_token uuid, attempts integer, last_error text, updated_at timestamptz, priority int, refresh_requested_at timestamptz, observed_at timestamptz, apply_cursor int, returned_rows int);
    create table public.integration_connections (unit_id bigint, provider text, status text, non_secret_config jsonb);
    insert into public.integration_connections values
      (1,'clinicorp','connected','{"subscriber_id":"test"}'),
      (2,'clinicorp','connected','{"subscriber_id":"test"}');
    create table public.system_secrets (key text primary key, secret text);
    insert into public.system_secrets values ('clinicorp_auto_sync_key','test-key');
    create schema cron;
    create table cron.job (jobid bigint generated always as identity, jobname text, schedule text, command text, active boolean default true);
    create function cron.schedule(text, text, text) returns bigint language sql
      as 'insert into cron.job(jobname,schedule,command) values ($1,$2,$3) returning jobid';
    create function cron.alter_job(id bigint, active boolean) returns void language sql
      as 'update cron.job j set active=$2 where j.jobid=$1';
    create schema net;
    create table net.calls (body jsonb);
    create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql
      as 'insert into net.calls values ($3) returning 1::bigint';
    create function private.require_clinicorp_service() returns void language plpgsql as 'begin return; end';
    create function private.payment_reminder_daily_excluded(s text) returns boolean language sql as 'select s like ''%NÃO MANDAR SCRIPT%''';
    create function private.payment_reminder_has_source_priority(bigint,timestamptz) returns boolean language sql
      as 'select current_setting(''test.reminder_priority'',true) is not distinct from ''on''';
    create function private.reserve_payment_reminder_source_read(p_unit_code text) returns boolean language sql
      as 'insert into private.clinicorp_sync_unit_limits (unit_id) select id from public.units where code=p_unit_code on conflict (unit_id) do update set updated_at=now() returning true';
  `);
  await db.exec(await read(`supabase/migrations/${migrationName}`));
  const day = (await query("select (now() at time zone 'America/Sao_Paulo')::date::text as day"))[0].day;
  for (const [id, unit] of [[101,1],[102,1],[103,1],[104,2],[105,1],[106,1]]) {
    await query("select private.test_create_reminder_installment($1,$2,$3)", [id, day, unit]);
    await query("update public.patient_units set clinicorp_patient_id = (10000+id)::text where id=$1", [id]);
    await query("update public.clinicorp_payment_snapshot set clinicorp_patient_id = (10000+$1::bigint)::text where clinicorp_payment_id='installment-' || $1::text", [id]);
  }
  await db.exec(`
    update public.patients set full_name = full_name || ' NÃO MANDAR SCRIPT' where id=102;
    update public.installments set status='paid' where id=103;
    update public.clinicorp_payment_snapshot set payment_form='cartão' where clinicorp_payment_id='installment-105';
    insert into public.patient_units (id, patient_id, unit_id, clinicorp_patient_id) values (206,106,2,'10206');
  `);
  assert.equal((await query("select private.queue_clinicorp_reminder_contacts() as queued"))[0].queued, 3);
  assert.deepEqual((await query("select patient_unit_id from private.clinicorp_patient_reminder_contact_jobs order by patient_unit_id")).map(x=>x.patient_unit_id), [101,104,106]);
  assert.equal((await query("select private.queue_clinicorp_reminder_contacts() as added"))[0].added, 0);
  assert.equal((await query("select count(*)::int as count from cron.job where active"))[0].count, 0);
  assert.equal((await query("select has_function_privilege('authenticated','public.claim_clinicorp_reminder_contact(text,bigint)','execute') as granted"))[0].granted, false);

  const claim = async (unit, target) => (await query("select public.claim_clinicorp_reminder_contact($1,$2) as job", [unit,target]))[0].job;
  const finish = async (job, phone, retry=false) => (await query(
    "select public.finish_clinicorp_reminder_contact($1,$2,'Paciente Exemplo',$3,$4) as saved",
    [job.patient_unit_id,job.lease_token,phone,retry],
  ))[0].saved;
  assert.equal(await claim("sorocaba", 104), null);
  assert.equal(await claim("sorocaba", null), null);
  await db.exec("set test.reminder_priority = 'on'");
  assert.equal(await claim("sorocaba", 101), null);
  await db.exec("set test.reminder_priority = 'off'");
  const job = await claim("sorocaba", 101);
  assert.equal(job.clinicorp_patient_id, "10101");
  assert.equal(await claim("sorocaba", 101), null);
  assert.equal(await finish({...job,lease_token:"00000000-0000-0000-0000-000000000000"}, "5555990005165"), false);
  assert.equal(await finish(job, "5555990005165"), true);
  assert.equal((await query("select phone from public.patients where id=101"))[0].phone, "5555990005165");
  assert.equal((await query("select source from private.clinicorp_patient_reminder_contacts where patient_unit_id=101"))[0].source, "clinicorp_api");
  assert.equal((await query("select private.queue_clinicorp_reminder_contacts() as added"))[0].added, 0);

  const retryJob = await claim("salto_de_pirapora", 104);
  assert.equal(await finish(retryJob, null, true), true);
  assert.equal(await claim("salto_de_pirapora", 104), null);
  assert.equal((await query("select count(*)::int as count from private.clinicorp_patient_reminder_contacts where patient_unit_id=104"))[0].count, 0);

  assert.equal(await finish(await claim("sorocaba", 106), "5555990005165"), true);
  assert.equal((await query("select phone from public.patients where id=106"))[0].phone, "5511999990000");
  assert.equal((await query("select phone from private.clinicorp_patient_reminder_contacts where patient_unit_id=106"))[0].phone, "5555990005165");
  await db.exec("update private.clinicorp_patient_reminder_contacts set checked_at=now()-interval '6 days 1 minute' where patient_unit_id=101");
  assert.equal((await query("select private.queue_clinicorp_reminder_contacts() as added"))[0].added, 1);
  await db.exec("update public.installments set status='paid' where id=101");
  assert.equal((await query("select private.queue_clinicorp_reminder_contacts() as added"))[0].added, 0);
  assert.equal((await query("select count(*)::int as count from private.clinicorp_patient_reminder_contact_jobs where patient_unit_id=101"))[0].count, 0);
  assert.equal((await query("select count(*)::int as count from net.calls"))[0].count, 0);
  assert.equal((await query("select private.dispatch_clinicorp_reminder_contacts(101) as request_id"))[0].request_id, 1);
  assert.deepEqual((await query("select body from net.calls"))[0].body,
    { patient_unit_id: 101, unit_code: "sorocaba" });
  assert.equal((await query("select count(*)::int as count from public.message_events"))[0].count, 0);
  console.log("Fila de atualização de contatos validada sem acesso de rede ou envio.");
} finally {
  await db.close();
}
