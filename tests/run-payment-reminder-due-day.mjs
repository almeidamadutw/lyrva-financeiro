// Optional isolated PostgreSQL test runner; no production configuration is read.
// Install @electric-sql/pglite outside the app and point LYVRA_PGLITE_MODULE to
// its dist/index.js, or make that package available to the Node resolver.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '@electric-sql/pglite');
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const migrationPath = process.argv[2] ?? 'supabase/migrations/20261130190246_reminders_on_due_date.sql';
const db = new PGlite();
const extract = (sql, start, delimiter) => {
  const from = sql.indexOf(start);
  assert.ok(from >= 0, `Missing function: ${start}`);
  const body = sql.indexOf(delimiter, from);
  const to = sql.indexOf(delimiter, body + delimiter.length);
  assert.ok(body >= 0 && to > body, `Missing function body: ${start}`);
  return sql.slice(from, to + delimiter.length + 1);
};
const snapshot = async () => (await db.query(`
  select md5(jsonb_build_object(
    'units',(select jsonb_agg(to_jsonb(u) order by id) from public.units u),
    'patients',(select jsonb_agg(to_jsonb(p) order by id) from public.patients p),
    'tasks',(select jsonb_agg(to_jsonb(t) order by id) from public.financial_tasks t),
    'installments',(select jsonb_agg(to_jsonb(i) order by id) from public.installments i),
    'collections',(select jsonb_agg(to_jsonb(c) order by id) from public.collection_cases c),
    'messages',(select jsonb_agg(to_jsonb(m) order by id) from public.message_events m)
  )::text) as checksum
`)).rows[0].checksum;

try {
  await db.exec(await read('tests/fixtures/payment-reminder-due-day-schema.sql'));
  await db.exec(extract(
    await read('supabase/migrations/20261019170000_use_clinicorp_installment_payment_form.sql'),
    'CREATE OR REPLACE FUNCTION private.clinicorp_verified_open_boleto_installment(', '$fn$'
  ));
  await db.exec(extract(
    await read('supabase/migrations/20260922140446_protect_collection_from_paid_clinicorp_rows.sql'),
    'create or replace function private.sync_installment_payment_reminder()', '$$'
  ));
  await db.exec(`create trigger sync_installment_payment_reminder
    after insert or update of due_date,status,expected_amount,payment_plan_id,clinicorp_source_state
    on public.installments for each row execute function private.sync_installment_payment_reminder()`);
  await db.exec(await read('supabase/migrations/20261020103500_boleto_reminder_preflight.sql'));
  await db.exec(await read('tests/fixtures/payment-reminder-due-day-before.sql'));

  const migration = await read(migrationPath);
  await db.exec(`begin;\n${migration}\ncommit;`);
  const first = await snapshot();
  await db.exec(`begin;\n${migration}\ncommit;`);
  assert.equal(await snapshot(), first, 'Running the migration twice must preserve all task state');

  const results = await db.exec(await read('tests/payment-reminder-due-day.sql'));
  const summary = results.find((result) => result.rows?.[0]?.scenarios_passed);
  assert.ok(summary, 'Expected SQL assertion summary');
  const payerMigration = await read('supabase/migrations/20261202133305_use_clinicorp_boleto_payer_for_reminders.sql');
  await db.exec(`begin;\n${payerMigration}\ncommit;`);
  await db.exec(`begin;\n${payerMigration}\ncommit;`);
  assert.equal(await snapshot(), first, 'Payer lookup must preserve all patient, task and financial records');
  const payerResults = await db.exec(await read('tests/payment-reminder-payer.sql'));
  const payerSummary = payerResults.find((result) => result.rows?.[0]?.scenarios_passed);
  assert.ok(payerSummary, 'Expected payer SQL assertion summary');
  const version = (await db.query('select version() as version')).rows[0].version;
  console.log(JSON.stringify({
    version, idempotence: 'passed', ...summary.rows[0], payer: payerSummary.rows[0],
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ message: error.message, detail: error.detail, where: error.where }, null, 2));
  process.exitCode = 1;
} finally {
  await db.close();
}
