// Isolated PostgreSQL regression for the contact used before a WhatsApp dispatch.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '@electric-sql/pglite');
const db = new PGlite();
const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const extract = (sql, name, delimiter = '$fn$') => {
  const from = sql.toLowerCase().indexOf(name.toLowerCase());
  assert.ok(from >= 0, `Função ausente: ${name}`);
  const body = sql.indexOf(delimiter, from);
  const end = sql.indexOf(delimiter, body + delimiter.length);
  assert.ok(body >= from && end > body, `Corpo da função ausente: ${name}`);
  return sql.slice(from, end + delimiter.length + 1);
};

const sources = 'supabase/migrations/';
const migrationNames = await readdir(new URL(`../${sources}`, import.meta.url));
const migrationWithSuffix = suffix => {
  const matches = migrationNames.filter(name => name.endsWith(suffix));
  assert.equal(matches.length, 1, `Esperada uma migração com o sufixo ${suffix}`);
  return `${sources}${matches[0]}`;
};
const migrationPath = process.argv[2] ?? migrationWithSuffix('_use_clinicorp_patient_reminder_contact.sql');
const operator = '00000000-0000-0000-0000-000000000001';
const excludedOperator = '00000000-0000-0000-0000-000000000003';
// Synthetic cases. The final digits model the regression without real contacts.
const titlePhone = '5555990001580';
const profilePhone = '5555990005165';
const patientDocument = '12345678909';
const otherDocument = '98765432100';

try {
  await db.exec(await read('tests/fixtures/payment-reminder-due-day-schema.sql'));
  await db.exec(`
    alter table public.patients add column cpf text, add column updated_at timestamptz default now();
    alter table public.patient_units add unique (id, unit_id), add unique (unit_id, clinicorp_patient_id),
      add column updated_at timestamptz default now();
    alter table public.clinicorp_payment_snapshot add column posting_day date, add column patient_name text;
    alter table public.installments add unique (id, unit_id);
    alter table public.message_events add column unit_id bigint, add column installment_id bigint,
      add column channel text, add column status text, add column sent_at timestamptz,
      add column scheduled_for timestamptz, add column created_at timestamptz default now();
    create table private.payment_reminder_daily_checks (
      unit_id bigint, task_id bigint, due_date date, outcome text, reason text, available_at timestamptz
    );
  `);

  const storage = await read(migrationWithSuffix('_clinicorp_patient_reminder_contacts.sql'));
  const contactTable = storage.match(/create table private\.clinicorp_patient_reminder_contacts \([\s\S]*?\n\);/);
  assert.ok(contactTable, 'A tabela de contatos do Clinicorp deve vir da migração real.');
  await db.exec(contactTable[0]);

  await db.exec(extract(await read(`${sources}20260914144921_apply_clinicorp_confirmed_payments_to_existing_records.sql`),
    'create or replace function private.normalize_match_text(', '$$'));
  await db.exec(extract(await read(`${sources}20261019170000_use_clinicorp_installment_payment_form.sql`),
    'create or replace function private.clinicorp_verified_open_boleto_installment('));
  const outbox = await read(`${sources}20261207155000_payment_reminder_dispatch_outbox.sql`);
  await db.exec(outbox.slice(0, outbox.indexOf('create function private.payment_reminder_dispatch_candidates(')));
  await db.exec(extract(outbox, 'create function private.payment_reminder_dispatch_candidates('));
  const daily = await read(`${sources}20261207184530_payment_reminder_daily_dispatch.sql`);
  for (const name of ['excluded', 'candidates']) {
    await db.exec(extract(daily, `create function private.payment_reminder_daily_${name}(`));
  }
  await db.exec(await read(`${sources}20261202133305_use_clinicorp_boleto_payer_for_reminders.sql`));
  await db.exec(extract(await read(`${sources}20261207184642_schedule_daily_payment_reminders.sql`),
    'create function public.get_payment_reminder_dispatch_overview('));

  const day = (await query("select (now() at time zone 'America/Sao_Paulo')::date::text as local_day"))[0].local_day;
  // Assigned IDs match task IDs to simplify identifying cases in failing assertions.
  const examples = [
    { id: 101, name: 'Pessoa Cadastro', payer: 'Pessoa Cadastro' },
    { id: 102, name: 'Pessoa Homonima', payer: 'Pessoa Homonima', payerDocument: otherDocument },
    { id: 103, name: 'Pessoa Terceiro', payer: 'Terceiro Exemplo', payerDocument: otherDocument },
    { id: 104, name: 'Pessoa Sem Contato', payer: 'Pessoa Sem Contato', missingContact: true },
    { id: 105, name: 'Pessoa Bloqueada', payer: 'Pessoa Bloqueada (NÃO MANDAR SCRIPT)' },
    { id: 106, name: 'Pessoa Enviada', payer: 'Pessoa Enviada' },
    { id: 107, name: 'Pessoa Envio Legado', payer: 'Pessoa Envio Legado' },
    { id: 201, name: 'Pessoa Outra Unidade', payer: 'Pessoa Outra Unidade', unit: 2, payerDocument: otherDocument },
  ];
  for (const { id, name, payer, unit = 1, payerDocument = patientDocument } of examples) {
    await query('select private.test_create_reminder_installment($1, $2, $3)', [id, day, unit]);
    await query('update public.patients set full_name = $2, cpf = $3, phone = $4 where id = $1',
      [id, name, patientDocument, titlePhone]);
    await query(`
      update public.clinicorp_payment_snapshot set
        posting_day = $2::date - 1, patient_name = $3,
        raw = jsonb_build_object('PatientName', $3::text, 'PayerName', $4::text,
          'PayerDocumentNumber', $5::text, 'PayerPhone', $6::text, 'PostDate', ($2::date - 1)::text)
      where clinicorp_payment_id = 'installment-' || $1::text and unit_id = $7
    `, [id, day, name, payer, payerDocument, titlePhone, unit]);
    await query(`
      insert into public.financial_tasks (id, unit_id, patient_id, installment_id, title, kind, due_at)
      overriding system value values ($1::bigint, $2, $1, $1, 'Lembrete de teste', 'payment_reminder',
        ($3::date::timestamp at time zone 'America/Sao_Paulo') + interval '9 hours')
    `, [id, unit, day]);
  }
  await query(`
    insert into private.payment_reminder_dispatches (
      request_id, unit_id, task_id, installment_id, due_date, requested_by, opt_in_confirmed_at,
      waba_id, phone_number_id, payer_phone_last4, status
    ) values (gen_random_uuid(), 1, 106, 106, $1, $2, now(), '100001', '100002', '1580', 'sent')
  `, [day, operator]);
  await query(`
    insert into public.message_events (unit_id, installment_id, kind, channel, status, scheduled_for)
    values (1, 107, 'boleto_reminder', 'whatsapp', 'delivered', $1::date::timestamp at time zone 'America/Sao_Paulo')
  `, [day]);

  await db.exec(await read(migrationPath));

  for (const { id, name, unit = 1, missingContact } of examples) {
    if (missingContact) continue;
    await query(`
      insert into private.clinicorp_patient_reminder_contacts
        (patient_unit_id, unit_id, clinicorp_patient_id, phone, full_name, checked_at, source)
      values ($1::bigint, $2, 'patient-' || $1::text, $3, $4, now(), 'clinicorp_api')
    `, [id, unit, profilePhone, name]);
  }

  const candidates = async (pDay = day) => query(`
    select task_id::int, payer_first_name, payer_phone
    from private.payment_reminder_dispatch_candidates('sorocaba', $1, null)
    order by task_id
  `, [pDay]);
  assert.deepEqual(await candidates(), [{ task_id: 101, payer_first_name: 'Pessoa', payer_phone: profilePhone }]);
  assert.deepEqual(await query(`
    select task_id::int, payer_phone from private.payment_reminder_daily_candidates('sorocaba', $1, null) order by task_id
  `, [day]), [{ task_id: 101, payer_phone: profilePhone }]);
  assert.deepEqual(await candidates('2000-01-01'), [], 'The new phone source must preserve daily due-date scope');

  await query("select set_config('request.jwt.claim.sub', $1, false)", [operator]);
  const overview = async () => query(`
    select task_id::int, status from public.get_payment_reminder_dispatch_overview($1, null)
    where task_id in (102, 103, 105, 106, 201) order by task_id
  `, [day]);
  assert.deepEqual(await overview(), [
    { task_id: 102, status: 'clinicorp_payer_identity_review' },
    { task_id: 103, status: 'clinicorp_payer_identity_review' },
    { task_id: 105, status: 'clinicorp_reminder_excluded' },
    { task_id: 106, status: 'sent' },
  ]);
  assert.deepEqual(await query(`
    select task_id::int, payer_phone_last4 from public.get_boleto_reminder_payers($1, array[101, 102, 104, 105, 201]::bigint[])
  `, [day]), [{ task_id: 101, payer_phone_last4: '5165' }]);

  const documents = () => query(`
    select task_id::int, patient_document from public.get_payment_reminder_patient_documents('sorocaba', $1,
      array[101, 102, 103, 104, 105, 106, 201]::bigint[]) order by task_id
  `, [day]);
  await db.exec('set role authenticated');
  await assert.rejects(documents, error => error.code === '42501');
  assert.equal((await overview()).length, 4);
  await db.exec('set role service_role');
  assert.deepEqual(await documents(), [{ task_id: 101, patient_document: patientDocument }]);
  await db.exec('reset role');

  await query("select set_config('request.jwt.claim.sub', $1, false)", [excludedOperator]);
  assert.deepEqual(await overview(), [], 'Inactive users must not see contacts requiring review');

  await db.exec("update private.clinicorp_patient_reminder_contacts set checked_at = now() - interval '9 days' where patient_unit_id = 101");
  assert.deepEqual(await candidates(), [], 'An expired patient contact must not be used');
  await db.exec('delete from private.clinicorp_patient_reminder_contacts where patient_unit_id = 101');
  assert.deepEqual(await candidates(), [], 'The boleto and local legacy phone cannot substitute for a verified patient contact');
  console.log('Contato do cadastro Clinicorp, revisão de pagador distinto, exceções e prevenção de duplicidade validados.');
} catch (error) {
  console.error(error.message, error.detail ?? '', error.where ?? '');
  process.exitCode = 1;
} finally {
  await db.close();
}
