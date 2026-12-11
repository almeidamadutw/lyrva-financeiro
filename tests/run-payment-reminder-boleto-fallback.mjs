import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : "@electric-sql/pglite");
const db = new PGlite();
const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const source = name => read(`supabase/migrations/${name}.sql`);
const query = async (sql, params) => (await db.query(sql, params)).rows;
const operator = "00000000-0000-0000-0000-000000000001";
const ficha = "5511991001234";
const boleto = "5521991001234";
const document = "12345678909";

async function applyFunction(migration, name, delimiter = "$fn$") {
  const sql = await source(migration);
  const start = sql.toLowerCase().indexOf(name);
  const body = sql.indexOf(delimiter, start);
  const end = sql.indexOf(delimiter, body + delimiter.length);
  assert.ok(start >= 0 && body > start && end > body, `Função ausente: ${name}`);
  await db.exec(sql.slice(start, end + delimiter.length + 1));
}

try {
  await db.exec(await read("tests/fixtures/payment-reminder-due-day-schema.sql"));
  await db.exec(`
    grant usage on schema private to service_role;
    alter table public.profiles add column role text, add column operational_area text;
    alter table public.patients add column cpf text;
    alter table public.installments add unique (id, unit_id);
    alter table public.clinicorp_payment_snapshot add column posting_day date, add column patient_name text;
    alter table public.message_events add column unit_id bigint, add column installment_id bigint,
      add column channel text, add column status text, add column sent_at timestamptz,
      add column scheduled_for timestamptz, add column created_at timestamptz default now();
    create table private.whatsapp_embedded_credentials (
      unit_id bigint primary key, waba_id text, phone_number_id text, token_cipher text, token_iv text
    );
    create table public.integration_connections (
      unit_id bigint, provider text, status text, secret_reference text, non_secret_config jsonb
    );
    insert into private.whatsapp_embedded_credentials values (1, '100001', '100002', 'test-cipher', 'test-iv');
    insert into public.integration_connections values (1, 'whatsapp', 'connected', 'private.whatsapp_embedded_credentials:1',
      '{"waba_id":"100001","phone_number_id":"100002","template_boleto_d1_status":"APPROVED", "template_boleto_d1":"test_template", "template_language":"pt_BR"}');
  `);
  await applyFunction("20260914144921_apply_clinicorp_confirmed_payments_to_existing_records",
    "create or replace function private.normalize_match_text(", "$$");
  await applyFunction("20261019170000_use_clinicorp_installment_payment_form",
    "create or replace function private.clinicorp_verified_open_boleto_installment(");
  await applyFunction("20261201182928_apply_whatsapp_delivery_status",
    "create or replace function private.whatsapp_delivery_rank(");
  await db.exec(await source("20261207155000_payment_reminder_dispatch_outbox"));
  await db.exec(await source("20261207184530_payment_reminder_daily_dispatch"));
  const contacts = await source("20261210140545_clinicorp_patient_reminder_contacts");
  await db.exec(contacts.match(/create table private\.clinicorp_patient_reminder_contacts \([\s\S]*?\n\);/)[0]);
  await db.exec(await source("20261210140628_use_clinicorp_patient_reminder_contact"));

  const [{ day }] = await query("select (now() at time zone 'America/Sao_Paulo')::date::text as day");
  await query(`
    with granted as (
      insert into private.payment_reminder_daily_authorizations (unit_id, authorization_reference)
      values (1, 'Autorização sintética') returning id
    )
    update private.payment_reminder_daily_units set enabled = true, authorization_id = (select id from granted),
      starts_on = $1, starts_at = '00:00:00', ends_at = '24:00:00' where unit_id = 1
  `, [day]);

  const task = async (id, options = {}) => {
    const { titlePhone = "+55 (21) 99100-1234", payerDocument = document, phone = ficha, expired = false, unit = 1 } = options;
    await query("select private.test_create_reminder_installment($1, $2, $3)", [id, day, unit]);
    await query("update public.patients set cpf = $2 where id = $1", [id, document]);
    await query(`
      update public.clinicorp_payment_snapshot set posting_day = $2::date - 1, patient_name = 'Pessoa Teste',
        raw = jsonb_build_object('PatientName', 'Pessoa Teste', 'PayerName', 'Pessoa Teste',
          'PayerDocumentNumber', $3::text, 'PayerPhone', $4::text, 'PostDate', ($2::date - 1)::text)
      where clinicorp_payment_id = 'installment-' || $1::text and unit_id = $5
    `, [id, day, payerDocument, titlePhone, unit]);
    await query(`
      insert into public.financial_tasks (id, unit_id, patient_id, installment_id, title, kind, due_at)
      overriding system value values ($1::bigint, $2, $1, $1, 'Lembrete de teste', 'payment_reminder',
        $3::date::timestamp at time zone 'America/Sao_Paulo')
    `, [id, unit, day]);
    await query(`
      insert into private.clinicorp_patient_reminder_contacts values
        ($1::bigint, $2, 'patient-' || $1::bigint::text, $3, 'Pessoa Teste', now() - $4::interval, 'clinicorp_api')
    `, [id, unit, phone, expired ? "9 days" : "0 seconds"]);
  };

  await task(101);
  await task(107);
  await query(`insert into private.payment_reminder_dispatches
    (request_id, unit_id, task_id, installment_id, due_date, requested_by, opt_in_confirmed_at,
      waba_id, phone_number_id, payer_phone_last4, status, external_message_id, error_code, provider_at)
    values (gen_random_uuid(), 1, 107, 107, $1, $2, now(), '100001', '100002', '1234', 'failed', 'wamid.legacy', '131026', now())`,
  [day, operator]);

  await db.exec(await source("20261211153136_allow_verified_boleto_reminder_fallback"));
  const preview = (taskId = null, unit = "sorocaba") => query(`
    select task_id::int, payer_phone from public.get_payment_reminder_daily_preview($1, $2, $3) order by task_id
  `, [unit, day, taskId]);
  const claim = runId => query(`select task_id::int, payer_phone from public.claim_payment_reminder_daily_batch('sorocaba', $1, $2)`, [day, runId]);
  const verification = taskIds => query(`select task_id::int, patient_document, payer_phone_source, payer_phone
    from public.get_payment_reminder_recipient_verification('sorocaba', $1, $2) order by task_id`, [day, taskIds]);
  const reserve = (taskId, runId, requestId, phone, phoneSource) => query(`
    select public.reserve_payment_reminder_daily_dispatch('sorocaba', $1, $2, $3, $4, '100001', '100002', 'Pessoa', $5${phoneSource ? ", $6" : ""}) as ok
  `, [day, taskId, runId, requestId, phone, ...(phoneSource ? [phoneSource] : [])]);

  await db.exec("set role authenticated");
  await assert.rejects(verification([101]), { code: "42501" });
  await db.exec("set role service_role");
  const originalRun = randomUUID();
  const originalId = randomUUID();
  assert.deepEqual(await claim(originalRun), [{ task_id: 101, payer_phone: ficha }]);
  assert.deepEqual(await reserve(101, originalRun, originalId, ficha), [{ ok: true }]);
  await query("select public.advance_payment_reminder_dispatch($1, 'accepted', 'wamid.original')", [originalId]);
  assert.deepEqual(await preview(), []);
  await query(`select public.apply_payment_reminder_delivery_status('100001', '100002', 'wamid.original', 'failed', now(), $1, '131026')`, [originalId]);
  assert.deepEqual(await preview(), [], "Configuração desligada por padrão");
  await db.exec("reset role");

  const failed = async (id, overrides = {}) => {
    const { code = "131026", status = "failed", proven = true } = overrides;
    await query(`
      insert into private.payment_reminder_dispatches (request_id, unit_id, task_id, installment_id, due_date, requested_by,
        opt_in_confirmed_at, waba_id, phone_number_id, payer_phone_last4, status, dispatch_origin, daily_authorization_id,
        recipient_source, recipient_phone_hash, external_message_id, error_code, provider_at)
      select gen_random_uuid(), 1, $1, $1, $2, null, now(), '100001', '100002', '1234', $3,
        'daily', authorization_id, 'clinicorp_patient', sha256(convert_to($4, 'UTF8')),
        case when $5 then 'wamid.test' || $1::bigint::text end, $6, case when $5 then now() end
      from private.payment_reminder_daily_units where unit_id = 1
    `, [id, day, status, ficha, proven, code]);
  };
  await task(102, { titlePhone: "+55 (11) 99100-1234" });
  await failed(102);
  await task(103);
  await failed(103, { status: "accepted" });
  await task(104);
  await failed(104, { status: "unconfirmed", proven: false });
  await task(105);
  await failed(105);
  await db.exec("update public.patients set reminder_opt_out = true where id = 105");
  await task(106, { expired: true });
  await failed(106);
  await task(108, { payerDocument: "98765432100" });
  await failed(108);
  await task(109);
  await failed(109, { proven: false });
  await task(110);
  await failed(110, { code: "131047" });
  await task(111);
  await failed(111);
  await db.exec("update public.installments set status = 'paid' where id = 111");
  await task(112, { phone: null });
  await task(113, { unit: 2 });
  await db.exec("update private.payment_reminder_daily_units set boleto_fallback_enabled = true where unit_id = 1");

  await db.exec("set role service_role");
  assert.deepEqual(await preview(), [{ task_id: 101, payer_phone: boleto }]);
  const [otherUnit] = await preview(null, "salto_de_pirapora");
  assert.deepEqual(otherUnit, { task_id: 113, payer_phone: ficha });
  assert.deepEqual(await query("select task_id from public.get_payment_reminder_dispatch_candidates('sorocaba', $1)", [day]), []);
  assert.deepEqual(await verification([101]), [
    { task_id: 101, patient_document: document, payer_phone_source: "clinicorp_boleto", payer_phone: boleto },
  ]);

  const alternateRun = randomUUID();
  const alternateId = randomUUID();
  assert.deepEqual(await claim(alternateRun), [{ task_id: 101, payer_phone: boleto }]);
  assert.deepEqual(await claim(randomUUID()), [], "A segunda checagem mantém a trava da unidade");
  assert.deepEqual(await reserve(101, alternateRun, alternateId, boleto), [{ ok: false }]);
  assert.deepEqual(await reserve(101, alternateRun, alternateId, ficha, "clinicorp_boleto"), [{ ok: false }]);
  assert.deepEqual(await reserve(101, alternateRun, alternateId, boleto, "clinicorp_boleto"), [{ ok: true }]);
  assert.deepEqual(await reserve(101, alternateRun, randomUUID(), boleto, "clinicorp_boleto"), [{ ok: false }]);
  await query(`select public.apply_payment_reminder_delivery_status('100001', '100002', 'wamid.alternate', 'failed', now(), $1, '131026')`, [alternateId]);
  assert.deepEqual(await preview(), [], "A falha da alternativa não permite uma terceira tentativa");
  await query(`select public.apply_payment_reminder_delivery_status('100001', '100002', 'wamid.alternate', 'delivered', now(), $1, null)`, [alternateId]);
  await db.exec("reset role");

  assert.deepEqual(await query(`select recipient_source, fallback_for
    from private.payment_reminder_dispatches where task_id = 101 order by created_at`), [
    { recipient_source: "clinicorp_patient", fallback_for: null },
    { recipient_source: "clinicorp_boleto", fallback_for: originalId },
  ]);
  await query("select set_config('request.jwt.claim.sub', $1, false)", [operator]);
  assert.deepEqual(await query(`select status from public.get_payment_reminder_dispatch_overview($1, 'sorocaba')
    where task_id = 101`, [day]), [{ status: "delivered" }]);

  await task(114);
  await failed(114);
  const [{ request_id: recoveringId }] = await query("select request_id from private.payment_reminder_dispatches where task_id = 114");
  await db.exec("set role service_role");
  const recoveringRun = randomUUID();
  assert.deepEqual(await claim(recoveringRun), [{ task_id: 114, payer_phone: boleto }]);
  await query(`select public.apply_payment_reminder_delivery_status('100001', '100002', 'wamid.test114', 'delivered', now(), $1, null)`, [recoveringId]);
  assert.deepEqual(await reserve(114, recoveringRun, randomUUID(), boleto, "clinicorp_boleto"), [{ ok: false }],
    "A entrega confirmada depois da seleção cancela a alternativa antes da reserva");
  console.log("Alternativa do boleto verificada em PostgreSQL com falha confirmada, deduplicação, permissões e histórico.");
} catch (error) {
  console.error(error.message, error.detail ?? "", error.where ?? "");
  process.exitCode = 1;
} finally {
  await db.close();
}
