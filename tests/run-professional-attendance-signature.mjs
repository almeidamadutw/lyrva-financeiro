import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
if (!modulePath) throw new Error("Informe o caminho de @electric-sql/pglite em LYVRA_PGLITE_MODULE.");
const { PGlite } = await import(modulePath);
const db = new PGlite();

const manager = "e2000000-0000-0000-0000-000000000001";
const operator = "e2000000-0000-0000-0000-000000000002";
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1kAAAAASUVORK5CYII=";
const migrations = [
  "20260902132434_initial_lyrva_schema.sql",
  "20261111143255_professional_pay_attendance.sql",
  "20261111143512_scope_professional_pay_operator_access.sql",
  "20261111184909_professional_pay_item_calculator.sql",
  "20261112125350_professional_pay_management_approval.sql",
  "20261112173236_professional_pay_fixed_day_services.sql",
  "20261112180711_professional_pay_profile_archiving.sql",
  "20261210171736_professional_attendance_tablet_signature.sql",
];

async function value(sql, params) {
  const { rows } = await db.query(sql, params);
  return rows[0]?.value;
}

const actor = userId => value("select set_config('request.jwt.claim.sub', $1, false) as value", [userId]);
const saveRule = (unit, rule) => value("select public.save_professional_pay_rule($1, $2) as value", [unit, rule]);
const saveDay = (unit, action, data) => value("select public.save_professional_attendance($1, $2, $3) as value", [unit, action, data]);
const sign = async (unit, professional, date, signature = png) => (await db.query(
  "select * from public.record_professional_attendance_signature($1, $2, $3, $4)",
  [unit, professional, date, signature],
)).rows[0];
const evidence = (unit, id) => value("select public.get_professional_attendance_signature($1, $2) as value", [unit, id]);

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text not null);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated;
  `);
  for (const name of migrations) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
  }
  await db.query(`
    insert into public.staff_invitations (email, full_name, role) values
      ('tablet-manager@example.invalid', 'Gestora de teste', 'gestora'),
      ('tablet-operator@example.invalid', 'Operador de teste', 'suporte')
  `);
  await db.exec(`
    insert into public.staff_invitation_units (invitation_id, unit_id)
    select i.id, u.id from public.staff_invitations i cross join public.units u
    where i.email like 'tablet-%@example.invalid';
  `);
  await db.query("insert into auth.users values ($1, 'tablet-manager@example.invalid'), ($2, 'tablet-operator@example.invalid')", [manager, operator]);
  const unit = await value("select id as value from public.units where code = 'sorocaba'");
  const otherUnit = await value("select id as value from public.units where code = 'salto_de_pirapora'");
  await db.query("insert into private.professional_pay_operators (user_id, unit_id) values ($1, $2)", [operator, unit]);

  const today = await value("select (now() at time zone 'America/Sao_Paulo')::date::text as value");
  const tomorrow = await value("select ((now() at time zone 'America/Sao_Paulo')::date + 1)::text as value");
  const yesterday = await value("select ((now() at time zone 'America/Sao_Paulo')::date - 1)::text as value");
  await db.exec("set role authenticated");
  await actor(manager);
  const rule = { effective_from: today, mode: "daily", daily_cents: 10000 };
  const draftProfessional = await saveRule(unit, { ...rule, name: "Profissional com pendência" });
  const noRuleProfessional = await saveRule(unit, { ...rule, name: "Profissional com regra futura", effective_from: tomorrow });
  const archived = await saveRule(unit, { ...rule, name: "Profissional arquivado" });
  const otherProfessional = await saveRule(otherUnit, { ...rule, name: "Profissional de outra unidade" });
  await value("select public.set_professional_pay_profile_archived($1, $2, true) as value", [unit, archived]);

  const ruleId = await value("select id as value from public.professional_pay_rules where professional_id = $1", [draftProfessional]);
  const day = { professional_id: draftProfessional, work_date: today, rule_id: ruleId, notes: "Observação já conferida", finance_signed: true };
  const draftId = await saveDay(unit, "pending", { ...day, revision: 0 });

  await actor(operator);
  await assert.rejects(sign(otherUnit, otherProfessional, today), { code: "42501" });
  await assert.rejects(sign(unit, otherProfessional, today), /profissional ativo desta unidade/);
  await assert.rejects(sign(unit, draftProfessional, yesterday), /dia do comparecimento/);
  await assert.rejects(sign(unit, archived, today), /profissional ativo desta unidade/);
  await assert.rejects(sign(unit, draftProfessional, today, "data:image/png;base64,aGVsbG8="), { code: "22023" });

  const signed = await sign(unit, draftProfessional, today);
  assert.equal(signed.id, draftId);
  assert.equal(signed.status, "pending");
  assert.equal(signed.professional_signed, true);
  assert.equal(signed.finance_signed, true);
  assert.equal(signed.notes, day.notes);
  assert.equal(signed.amount_cents, null);
  assert.equal(signed.approved_at, null);
  assert.equal(signed.paid_on, null);
  assert.equal(signed.updated_by, operator);
  assert.ok(signed.tablet_signed_at instanceof Date);
  assert.equal(await evidence(unit, draftId), png);
  await assert.rejects(evidence(otherUnit, draftId), { code: "42501" });
  await assert.rejects(db.query("select signature_png from private.professional_attendance_signatures"), { code: "42501" });
  assert.deepEqual(await sign(unit, draftProfessional, today), signed);

  const created = await sign(unit, noRuleProfessional, today);
  assert.equal(created.revision, 1);
  assert.equal(created.status, "pending");
  assert.equal(created.finance_signed, false);
  assert.equal(created.rule_id, null);
  await saveDay(unit, "cancel", { professional_id: noRuleProfessional, revision: 1, work_date: today, reason: "Unidade selecionada incorretamente" });
  await assert.rejects(sign(unit, noRuleProfessional, today), /Reabra a diária cancelada/);
  assert.equal(await evidence(unit, created.id), png);

  await assert.rejects(saveDay(unit, "pending", { ...day, revision: 1 }), /Este dia foi alterado/);
  await saveDay(unit, "pending", { ...day, revision: signed.revision, professional_signed: false });
  assert.equal(await value("select professional_signed as value from public.professional_attendance where id = $1", [draftId]), true);
  await saveDay(unit, "validate", { ...day, revision: signed.revision + 1, professional_signed: true });
  await assert.rejects(saveDay(unit, "pay", { ...day, revision: signed.revision + 2, paid_on: today }), /Aguarde a aprovação/);

  await actor(manager);
  assert.equal(await evidence(otherUnit, draftId), null);
  await value("select public.approve_professional_attendance($1, $2, $3) as value", [unit, draftId, signed.revision + 2]);
  await saveDay(unit, "pay", { ...day, revision: signed.revision + 3, paid_on: today });
  assert.equal(await value("select status as value from public.professional_attendance where id = $1", [draftId]), "paid");
  assert.equal(await value(`
    select count(*)::int as value from public.professional_attendance_history
    where attendance_id = $1 and actor_name = 'Operador de teste'
      and snapshot ->> 'signature_event' = 'tablet_signed' and not snapshot ? 'signature_png'
  `, [draftId]), 1);

  await db.exec("set role anon");
  await assert.rejects(evidence(unit, draftId), { code: "42501" });
  await assert.rejects(sign(unit, draftProfessional, today), { code: "42501" });
  console.log("Assinatura no tablet verificada em PostgreSQL com presença pendente, acesso por unidade, reenvio e aprovação financeira.");
} finally {
  await db.close();
}
