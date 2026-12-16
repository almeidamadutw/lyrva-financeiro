// Isolated database only. Never use hosted credentials or production patient data.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const path = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : "@electric-sql/pglite");
const read = file => readFile(new URL("../" + file, import.meta.url), "utf8");
const db = new PGlite();
const login = n => db.exec(`reset role; set role authenticated;
  set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000${n}';`);
const list = async (unit = null) => (await db.query("select public.get_patient_terminations($1) as data", [unit])).rows[0].data;
const save = async entry => (await db.query("select public.save_patient_termination($1) as data", [JSON.stringify(entry)])).rows[0].data;
const record = {
  id: randomUUID(), revision: 0, unit_id: 1, patient_name: "Teste A", reason: "Mudança",
  cancelled_on: "2025-01-01", signed: false, signed_on: null, direction: "refund", total_cents: 10001, method: "Pix",
  parts: [{ cents: 5001, due_on: "2025-02-28", paid: true, paid_on: "2025-02-27" },
    { cents: 5000, due_on: "2025-03-31", paid: false, paid_on: null }],
};
try {
  await db.exec(await read("tests/fixtures/payment-reminder-due-day-schema.sql"));
  await db.exec(`
    grant usage on schema private to authenticated;
    alter table profiles add role text default 'membro', add operational_area text default 'collections';
    insert into profiles(user_id,role,operational_area) values
      ('00000000-0000-0000-0000-000000000004','ceo','management'),
      ('00000000-0000-0000-0000-000000000005','suporte','support'),
      ('00000000-0000-0000-0000-000000000006','membro','support');
    insert into profile_units select user_id,1 from profiles where user_id::text ~ '[456]$';
    insert into profile_units values('00000000-0000-0000-0000-000000000004',2);
  `);
  const migration = await read("supabase/migrations/20261216181242_patient_terminations.sql");
  await db.exec(migration);
  await db.exec(migration);
  await db.exec("set role anon");
  await assert.rejects(list(), {code:"42501"});
  await assert.rejects(save(record), {code:"42501"});
  for (const n of [3,5,6,7]) {
    await login(n);
    await assert.rejects(list(), {code:"42501"});
    await assert.rejects(save(record), {code:"42501"});
  }
  await login(1);
  assert.deepEqual((await list()).rows, []);
  assert.deepEqual((await list()).units.map(u => u.id), [1]);
  await assert.rejects(db.query("select * from private.patient_terminations"), {code:"42501"});
  await assert.rejects(db.query("select * from private.patient_termination_history"), {code:"42501"});
  await assert.rejects(list("salto_de_pirapora"), {code:"42501"});
  await assert.rejects(save({...record, unit_id:2}), {code:"42501"});
  const saved = await save(record);
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.parts, record.parts);
  assert.deepEqual((await list()).rows, [saved]);
  await assert.rejects(save(record), {code:"40001"});
  await assert.rejects(save({...saved, direction:"receive"}), {code:"22023"});
  const done = await save({...saved, signed:true, signed_on:"2025-01-02", parts:saved.parts.map(p=>({...p, paid:true}))});
  await assert.rejects(save({...saved, reason:"edição antiga"}), {code:"40001"});
  assert.deepEqual((await list("sorocaba")).rows, [done]);
  const reopened = await save({...done, parts:record.parts});
  assert.equal(reopened.revision, 3);
  for (const change of [
    {patient_name:" "}, {patient_name:1}, {reason:[]}, {method:"\n"}, {method:123}, {reason:"\n"}, {total_cents:10000}, {parts:[]}, {direction:"none"}, {method:""},
    {signed_on:"2025-01-01"}, {signed:true, signed_on:"2999-01-01"},
    {parts:[{cents:10001, paid:false, paid_on:"2025-01-01"}]}, {parts:[{cents:10001, paid:true, paid_on:"2999-01-01"}]},
    {parts:[{cents:10001, paid:"true"}]}, {parts:[{cents:10001,paid:false,due_on:"infinity"}]}, {parts:[{cents:10002, paid:false},{cents:-1,paid:true}]},
  ]) await assert.rejects(save({...record, id:randomUUID(), ...change}), error=>["22023","23514"].includes(error.code));
  const none = await save({...record, id:randomUUID(), direction:"none", method:null, parts:[], total_cents:0});
  assert.equal(none.parts.length, 0);
  await login(2);
  assert.equal((await list()).rows.length, 0);
  await assert.rejects(save({...reopened,unit_id:2}), {code:"40001"});
  const one = await save({...record,id:randomUUID(),unit_id:2,direction:"receive",parts:[{cents:10001,paid:false}]});
  assert.equal(one.parts[0].paid,false);
  await login(4);
  assert.equal((await list()).rows.length, 3);
  assert.deepEqual((await list("salto_de_pirapora")).rows,[one]);
  await db.exec("reset role");
  assert.equal((await db.query("select count(*)::int as n from private.patient_termination_history")).rows[0].n, 5);
  assert.equal((await db.query("select count(*)::int as n from financial_tasks")).rows[0].n, 0);
  console.log("Distratos OK: cadastro, parcelas, estornos, assinatura, histórico, concorrência e permissões.");
} catch (error) {
  console.error(error.message, error.where, error.detail, error.code);
  process.exitCode = 1;
} finally { await db.close(); }
