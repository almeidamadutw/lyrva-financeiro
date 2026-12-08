import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
if (!modulePath) throw new Error("Defina LYVRA_PGLITE_MODULE com o caminho do módulo PGlite.");
const { PGlite } = await import(modulePath);
const db = await PGlite.create();
const query = async (sql, params = []) => (await db.query(sql, params)).rows;

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema private;
    create schema extensions;
    create schema net;
    create schema cron;
    grant usage on schema private to service_role;

    create table public.units (id bigint primary key, code text, is_active boolean);
    create table public.patients (id bigint primary key, full_name text);
    create table public.installments (id bigint primary key, unit_id bigint, due_date date, clinicorp_installment_id text);
    create table public.financial_tasks (
      id bigint primary key, unit_id bigint, patient_id bigint, installment_id bigint, kind text, due_at timestamptz
    );
    create table public.clinicorp_payment_snapshot (unit_id bigint, clinicorp_payment_id text, patient_name text, raw jsonb);
    create table private.payment_reminder_daily_units (
      unit_id bigint primary key, enabled boolean, authorization_id bigint, starts_at time, ends_at time, starts_on date
    );
    create table private.payment_reminder_dispatches (
      request_id uuid primary key, unit_id bigint, installment_id bigint, due_date date, status text, updated_at timestamptz
    );
    create table private.payment_reminder_daily_checks (unit_id bigint, task_id bigint, due_date date, outcome text, reason text);

    create function private.payment_reminder_daily_available(text, date) returns boolean language sql
    as 'select exists (
      select 1
      from private.payment_reminder_daily_units config
      join public.units unit on unit.id = config.unit_id
      where unit.code = $1 and unit.is_active and config.enabled
        and config.authorization_id is not null and $2 >= config.starts_on
    )';
    create function private.payment_reminder_daily_excluded(text) returns boolean language sql
    as 'select coalesce($1, '''') like ''%não mandar script%''';
    create function private.has_unit_access(bigint) returns boolean language sql as 'select $1 = 1';
    create function private.current_user_active() returns boolean language sql as 'select true';

    create function extensions.gen_random_bytes(integer) returns bytea language sql
    as 'select sha256(convert_to(gen_random_uuid()::text, ''UTF8''))';
    create table net.requests(id bigint generated always as identity, headers jsonb, body jsonb);
    create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
    returns bigint language sql as 'insert into net.requests(headers, body) values ($2, $3) returning id';

    create table cron.job(jobid bigint primary key, jobname text, active boolean);
    create function cron.schedule(text, text, text) returns bigint language sql
    as 'insert into cron.job values (1, $1, true) returning jobid';
    create function cron.alter_job(job_id bigint, active boolean) returns void language sql
    as 'update cron.job set active = $2 where jobid = $1';

    insert into public.units values (1,'sorocaba',true),(2,'salto_de_pirapora',true);
    insert into private.payment_reminder_daily_units values
      (1,false,null,'09:00','18:00',null),(2,true,10,'09:00','18:00',current_date);
  `);

  await db.exec(await readFile(new URL(
    "../supabase/migrations/20261207184642_schedule_daily_payment_reminders.sql", import.meta.url,
  ), "utf8"));
  await db.exec(await readFile(new URL(
    "../supabase/migrations/20261208180155_allow_untargeted_daily_reminder_token.sql", import.meta.url,
  ), "utf8"));
  const [cron] = await query("select active from cron.job");
  assert.equal(cron.active, false);

  const [disabled] = await query("select private.enqueue_payment_reminder_daily_request('sorocaba', 'send') as id");
  assert.equal(disabled.id, null);
  const [enqueued] = await query("select private.enqueue_payment_reminder_daily_request('sorocaba', 'simulate', 42) as id");
  const [request] = await query("select headers, body from net.requests where id = $1", [enqueued.id]);
  const token = request.headers.Authorization.slice("Bearer ".length);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.deepEqual(request.body, { mode: "simulate", task_id: 42, unit_code: "sorocaba" });
  assert.deepEqual(await query("select octet_length(token_hash) as bytes from private.payment_reminder_daily_tokens"), [{ bytes: 32 }]);

  const consume = async (unit, mode, taskId, tokenToConsume = token) => (await query(
    "select public.consume_payment_reminder_daily_token($1, $2, $3, $4) as ok", [tokenToConsume, unit, mode, taskId],
  ))[0].ok;
  await db.exec("set role authenticated");
  await assert.rejects(consume("sorocaba", "simulate", 42), error => error.code === "42501");
  assert.deepEqual((await query("select unit_code, enabled from public.get_payment_reminder_daily_schedule()")), [
    { unit_code: "sorocaba", enabled: false },
  ]);
  await db.exec("set role service_role");
  await assert.rejects(query("select token_hash from private.payment_reminder_daily_tokens"), error => error.code === "42501");
  assert.equal(await consume("sorocaba", "send", null), false);
  assert.equal(await consume("salto_de_pirapora", "simulate", 42), false);
  assert.equal(await consume("sorocaba", "simulate", 43), false);
  assert.equal(await consume("sorocaba", "simulate", 42), true);
  assert.equal(await consume("sorocaba", "simulate", 42), false);
  await db.exec("reset role");

  const [expiring] = await query("select private.enqueue_payment_reminder_daily_request('sorocaba', 'simulate') as id");
  const [expiringRequest] = await query("select headers from net.requests where id = $1", [expiring.id]);
  await db.exec("update private.payment_reminder_daily_tokens set expires_at = now() - interval '1 second'");
  assert.deepEqual(await query(
    "select public.consume_payment_reminder_daily_token($1, 'sorocaba', 'simulate') as ok",
    [expiringRequest.headers.Authorization.slice("Bearer ".length)],
  ), [{ ok: false }]);

  const units = ["sorocaba", "salto_de_pirapora"];
  const enqueue = async (unit, taskId = null) => (await query(
    "select private.enqueue_payment_reminder_daily_request($1, 'send', $2) as id", [unit, taskId],
  ))[0].id;
  const requestCount = async () => (await query("select count(*)::int as total from net.requests"))[0].total;
  const before = await requestCount();

  await db.exec(`update private.payment_reminder_daily_units set enabled = true, authorization_id = 10,
    starts_on = (now() at time zone 'America/Sao_Paulo')::date + 1`);
  for (const unit of units) assert.equal(await enqueue(unit), null);
  assert.equal(await requestCount(), before);

  // Exercise the first eligible run using only the database's mock HTTP queue.
  await db.exec(`update private.payment_reminder_daily_units
    set starts_on = (now() at time zone 'America/Sao_Paulo')::date`);
  for (const unit of units) {
    assert.equal(await enqueue(unit, 42), null);
    const id = await enqueue(unit);
    const [queued] = await query("select headers, body from net.requests where id = $1", [id]);
    assert.deepEqual(queued.body, { mode: "send", unit_code: unit });
    const queuedToken = queued.headers.Authorization.slice("Bearer ".length);
    assert.equal(await consume(unit, "simulate", null, queuedToken), false);
    assert.equal(await consume(unit, "send", null, queuedToken), true);
    assert.equal(await consume(unit, "send", null, queuedToken), false);
  }
  assert.equal(await requestCount(), before + units.length);
  console.log("Agendamento, janela, autorização, consumo único e fila HTTP simulada testados.");
} finally {
  await db.close();
}
