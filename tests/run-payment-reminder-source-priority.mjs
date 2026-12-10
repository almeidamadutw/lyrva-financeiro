import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
if (!modulePath) throw new Error("Defina LYVRA_PGLITE_MODULE com o caminho do módulo PGlite.");
const { PGlite } = await import(modulePath);
const db = await PGlite.create();
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const scalar = async (sql, params = []) => (await query(sql, params))[0].value;
const migration = (filename) => readFile(new URL(`../supabase/migrations/${filename}`, import.meta.url), "utf8");
const units = [[1, "sorocaba"], [2, "salto_de_pirapora"]];

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema private;
    create schema cron;
    set time zone 'Pacific/Auckland';

    create table cron.job (jobname text, active boolean);
    create table public.units (id bigint primary key, code text, is_active boolean);
    create table public.patients (id bigint primary key, full_name text);
    create table public.financial_tasks (id bigint primary key, unit_id bigint, patient_id bigint);
    create table public.clinicorp_payment_snapshot (
      unit_id bigint, clinicorp_payment_id text, posting_day date, patient_name text, raw jsonb
    );
    create table private.payment_reminder_daily_units (
      unit_id bigint primary key, enabled boolean, authorization_id bigint, starts_at time, ends_at time, starts_on date
    );
    create table private.payment_reminder_daily_authorizations (id bigint, unit_id bigint, authorized_at timestamptz);
    create table private.payment_reminder_daily_checks (
      unit_id bigint, due_date date, task_id bigint, outcome text, available_at timestamptz
    );
    create table private.clinicorp_sync_control (singleton boolean, enabled boolean, claims bigint, last_unit_id bigint);
    create table private.clinicorp_sync_unit_limits (
      unit_id bigint primary key, next_source_at timestamptz, updated_at timestamptz
    );
    create table private.clinicorp_sync_days (
      id bigint primary key, unit_id bigint, posting_day date, phase text, status text,
      next_attempt_at timestamptz, lease_until timestamptz, lease_token uuid, priority integer,
      last_success_at timestamptz, refresh_requested_at timestamptz, observed_at timestamptz,
      apply_cursor integer, returned_rows integer, attempts integer, last_error text, updated_at timestamptz
    );
    create function private.require_clinicorp_service() returns void language sql as 'select';

    -- Model titles present in the original dispatch queue, with synthetic names below.
    create function private.payment_reminder_dispatch_candidates(p_unit_code text, p_day date, p_task_id bigint)
    returns table (
      unit_id bigint, task_id bigint, installment_id bigint, clinicorp_installment_id text,
      clinicorp_patient_id text, due_date date, expected_amount numeric, payer_first_name text, payer_phone text
    ) language sql as $fixture$
      select u.id, t.id, t.id, t.id::text, t.patient_id::text, p_day, 10::numeric, 'Pessoa', '5515999990000'
      from public.financial_tasks t join public.units u on u.id = t.unit_id
      where u.code = p_unit_code and (p_task_id is null or t.id = p_task_id);
    $fixture$;

    insert into cron.job values ('lyvra_payment_reminders_daily', true);
    insert into public.units values (1, 'sorocaba', true), (2, 'salto_de_pirapora', true);
    insert into private.payment_reminder_daily_units
      select id, true, id, '09:00', '18:00', (now() at time zone 'America/Sao_Paulo')::date from public.units;
    insert into private.payment_reminder_daily_authorizations
      select id, id, now() - interval '2 days' from public.units;
    insert into private.clinicorp_sync_control values (true, true, 0, null);
    insert into private.clinicorp_sync_days (id, unit_id, posting_day, phase, status, next_attempt_at, priority, attempts)
      values (1, 1, current_date, 'fetch', 'pending', now(), 300, 0),
        (2, 2, current_date, 'fetch', 'pending', now(), 300, 0),
        (3, 1, current_date, 'apply', 'retry', now(), 20, 0);
    insert into public.patients values (1, 'Pessoa A'), (2, 'Pessoa B'), (3, 'Pessoa C (NÃO MANDAR SCRIPT)'), (4, 'Pessoa D');
    insert into public.financial_tasks values (11, 1, 1), (22, 2, 2), (33, 1, 3), (44, 2, 4);
    insert into public.clinicorp_payment_snapshot values
      (1, '11', current_date, null, '{}'), (2, '22', current_date, null, '{}'),
      (1, '33', current_date, null, '{}'), (2, '44', current_date, null, '{"PayerName":"Pessoa D nao mandar script"}');
  `);

  const dispatch = await migration("20261207184530_payment_reminder_daily_dispatch.sql");
  for (const name of ["excluded", "active_unit", "candidates", "group"]) {
    const definition = dispatch.match(new RegExp(`create function private\\.payment_reminder_daily_${name}\\([\\s\\S]*?\\$fn\\$;`));
    assert.ok(definition, `Função real ausente: ${name}`);
    await db.exec(definition[0]);
  }
  const priorityMigration = await migration("20261210130659_prioritize_daily_payment_reminders.sql");
  await db.exec(priorityMigration);
  await db.exec(priorityMigration);

  const day = await scalar("select (now() at time zone 'America/Sao_Paulo')::date::text as value");
  const priority = (id, time) => scalar("select private.payment_reminder_has_source_priority($1, $2) as value", [id, `${day}T${time}-03:00`]);
  const available = (code) => scalar("select private.payment_reminder_daily_available($1, $2) as value", [code, day]);
  const claim = () => scalar("select public.claim_clinicorp_sync_job() as value");

  for (const [id, code] of units) {
    assert.equal(await priority(id, "08:58:59"), false);
    assert.equal(await priority(id, "08:59:00"), true);
    assert.equal(await priority(id, "09:00:00"), true);
    assert.equal(await priority(id, "18:00:00"), false);
    assert.deepEqual(await query("select task_id::int from private.payment_reminder_daily_group($1, $2, null, true)", [code, day]), [{ task_id: id === 1 ? 11 : 22 }]);
  }

  await db.exec("update private.payment_reminder_daily_units set starts_on = starts_on + 1");
  for (const [id, code] of units) {
    assert.equal(await priority(id, "09:00:00"), false);
    assert.equal(await available(code), false);
  }
  await db.exec("update private.payment_reminder_daily_units set starts_on = starts_on - 1");
  await db.exec("update cron.job set active = false");
  for (const [id] of units) assert.equal(await priority(id, "09:00:00"), false);
  await db.exec("update cron.job set active = true");

  await db.exec("update private.payment_reminder_daily_units set starts_at = '00:00', ends_at = '23:59:59.999999'");
  assert.equal((await claim()).phase, "apply");
  await db.exec("update private.clinicorp_sync_days set status = 'done', next_attempt_at = 'infinity' where id = 3");
  assert.equal(await claim(), null);

  // A batch already claimed for checking protects its unit; a batch in cooldown yields its unit.
  await db.query("insert into private.payment_reminder_daily_checks values (1,$1,11,'checking','infinity'),(2,$1,22,'retry','infinity')", [day]);
  assert.equal(await priority(1, "09:00:00"), true);
  assert.equal(await priority(2, "09:00:00"), false);
  const financialRead = await claim();
  assert.equal(financialRead.phase, "fetch");
  assert.equal(financialRead.unit_code, "salto_de_pirapora");

  await db.exec("delete from private.payment_reminder_daily_checks");
  assert.equal(await available("sorocaba"), true);
  assert.equal(await available("salto_de_pirapora"), false);
  await db.exec("update private.clinicorp_sync_unit_limits set next_source_at = '-infinity'");
  assert.equal(await available("salto_de_pirapora"), false);
  await db.exec("update private.clinicorp_sync_days set status = 'done' where id = 2");
  assert.equal(await available("salto_de_pirapora"), true);

  // Once only the two excluded titles remain, neither unit blocks financial reads.
  await db.exec("delete from public.financial_tasks where id in (11, 22)");
  for (const [id, code] of units) {
    assert.equal(await priority(id, "09:00:00"), false);
    assert.equal(await available(code), false);
  }
  assert.equal((await claim()).phase, "fetch");
  console.log("Prioridade às 09h nas duas unidades, exceções, pausas e retomada financeira validadas sem rede.");
} finally {
  await db.close();
}
