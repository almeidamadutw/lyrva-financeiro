// In-memory PostgreSQL only. Never connects to either app or the Clinicorp API.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(mod ? pathToFileURL(resolve(mod)).href : '@electric-sql/pglite');
const db = new PGlite();
const read = (name) => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
const fiscal = await read('20261204140254_unified_paid_boleto_fiscal_queue.sql');
const calendar = fiscal.match(/create or replace function private\.fiscal_clinicorp_day[\s\S]*?\$function\$;/i)?.[0];
assert.ok(calendar);
const migration = await read('20261217151000_match_programmed_entry_receipts.sql');
const key = randomBytes(32).toString('hex');
const item = {
  ref: '10000000-0000-4000-8000-000000000001', unit: 'sorocaba', business: '9007199254740993',
  patient: '801', treatment: '901', due: '2025-09-30', agreed: '2025-09-01', cents: 13333,
};
const alt = { ...item, ref: '20000000-0000-4000-8000-000000000001' };
const expected = [{ ref: item.ref, payment_id: '9007199254740997', paid_on: '2025-10-01' }];
const check = async (batch = [item]) => (
  await db.query('select public.match_programmed_entry_receipts($1::jsonb) as hits', [JSON.stringify(batch)])
).rows[0].hits;
const headers = async (s) => db.query("select set_config('request.headers', $1, false)", [s]);
const header = (k) => headers(JSON.stringify({ 'x-avera-receipts-key': k }));
const mustDeny = async (action) => assert.rejects(action, (err) => err.code === '42501');
try {
  await db.exec(`
    create schema private;
    create role authenticated;
    create role service_role;
    create role anon;
    create table public.units (id bigint primary key, code text unique, is_active boolean);
    create table public.clinicorp_payment_snapshot (
      unit_id bigint, clinicorp_payment_id text, clinicorp_patient_id text,
      amount numeric, due_date date, source_presence text, payment_confirmed boolean,
      payment_received boolean, cancelled boolean, raw jsonb, primary key(unit_id, clinicorp_payment_id)
    );
    create table public.payments (
      unit_id bigint, clinicorp_payment_id text, installment_id uuid, source text, amount numeric,
      status text, reversed_at timestamptz
    );
    create table public.installments (
      id uuid, unit_id bigint, clinicorp_installment_id text, source text,
      expected_amount numeric, paid_amount numeric, status text
    );
    insert into public.units values (1,'sorocaba',true), (2,'salto_de_pirapora',true);
    insert into public.clinicorp_payment_snapshot values
      (1,'9007199254740997','801',133.33,'2025-09-30','present',true,true,false,
      '{"ReceiverBusinessId":9007199254740993,"TreatmentId":901,"ReceivedDate":"2025-10-01T16:00:00","ConfirmedDate":"2025-10-02","ExternalStatus":"PAID"}');
    ${calendar}
  `);
  await db.exec('begin;\n' + migration + '\ncommit;');
  await db.exec('set role anon');
  await mustDeny(check);
  await header(key);
  await mustDeny(check); // no secret configured
  await db.exec('reset role');
  await db.query("insert into private.avera_receipts_auth(token_sha256) values (sha256(convert_to($1, 'UTF8')))", [key]);
  await db.exec('begin;\n' + migration + '\ncommit;');
  await db.exec('set role authenticated');
  await mustDeny(check);
  await db.exec('set role anon');
  await mustDeny(() => db.query('select * from private.avera_receipts_auth'));
  await mustDeny(() => db.query('select * from public.clinicorp_payment_snapshot'));
  for (const bad of ['', '{}', 'no-json', '{"x-avera-receipts-key":"a"}']) {
    await headers(bad);
    await mustDeny(check);
  }
  await header(randomBytes(32).toString('hex'));
  await mustDeny(check);
  await header(key);
  for (const bad of [[], null, {}, Array(101).fill(item)]) {
    await assert.rejects(() => check(bad), (e) => e.code === '22023');
  }
  assert.deepEqual(await check(), expected);
  assert.deepEqual(await check(), expected); // no mutation
  assert.deepEqual(await check([item, item]), []);
  assert.deepEqual(await check([item, alt]), []);
  assert.deepEqual(await check([item, { ...alt, patient: '802' }]), expected);
  for (const change of [
    { unit: 'salto_de_pirapora' }, { business: '9007199254740992' }, { patient: '802' },
    { treatment: null }, { treatment: '902' }, { due: '2025-10-01' }, { cents: 13332 },
    { cents: 13334 }, { cents: '13333' }, { due: 'invalid' }, { agreed: '2025-10-02' },
  ]) assert.deepEqual(await check([{ ...item, ...change }]), []);
  await db.exec('reset role');
  const changed = async (sql, result = []) => {
    await db.exec('begin; ' + sql + '; set local role anon;');
    assert.deepEqual(await check(), result, sql);
    await db.exec('rollback;');
  };
  for (const flag of [
    "source_presence = 'missing'", 'cancelled = true', 'payment_confirmed = false', 'payment_received = false',
    `raw = raw || '{"Canceled":"X"}'`, `raw = raw || '{"CancelInstallment":"X"}'`,
    `raw = raw || '{"ExternalStatus":"PENDING"}'`, "raw = raw - 'TreatmentId'",
    `raw = raw || '{"ReceivedDate":"2025-08-31"}'`, `raw = raw || '{"ReceivedDate":"2200-01-01"}'`,
    "raw = raw - 'ReceivedDate' - 'ConfirmedDate'",
  ]) await changed('update public.clinicorp_payment_snapshot set ' + flag);
  await changed("update public.clinicorp_payment_snapshot set raw = raw - 'ReceivedDate'",
    [{ ...expected[0], paid_on: '2025-10-02' }]);
  await changed('update public.units set is_active = false');
  await changed(`insert into public.clinicorp_payment_snapshot
    select unit_id, '55', clinicorp_patient_id, amount, due_date, source_presence, payment_confirmed,
      payment_received, cancelled, raw from public.clinicorp_payment_snapshot`);
  await changed(`insert into public.payments values (1,'9007199254740997',null,'clinicorp',133.33,'reversed',now())`);
  await changed(`insert into public.payments values (1,'9007199254740997',null,'clinicorp',100,'confirmed',null)`);
  await changed(`insert into public.installments values (gen_random_uuid(),1,'9007199254740997','clinicorp',133.33,100,'open')`);
  await changed(`insert into public.installments values (gen_random_uuid(),1,'9007199254740997','clinicorp',133.33,133.33,'paid');
    insert into public.payments select 1,'777',id,'clinicorp',133.33,'refunded',null from public.installments`);
  console.log('OK: authentication, read-only permissions, unit, exact match, date, reversal, ambiguity and partial payment.');
} finally {
  await db.close();
}
