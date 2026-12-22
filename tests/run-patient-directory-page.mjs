// Isolated PostgreSQL, synthetic data only.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const path = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : "@electric-sql/pglite");
const db = new PGlite();
const migration = await readFile(new URL("../supabase/migrations/20261222170200_patient_directory_page.sql", import.meta.url), "utf8");
const page = async (unit = null, status = "open", query = "", offset = 0) =>
  (await db.query("select * from public.get_patient_directory_page($1,$2,$3,$4)", [unit,status,query,offset])).rows;
try {
  await db.exec(`
    create role authenticated;
    create role anon;
    create table public.patients (id bigint primary key,full_name text);
    insert into public.patients select i, 'Teste ' || lpad(i::text,3,'0') from generate_series(1,110) i;
    insert into public.patients values (111,'Ângela'), (112,'Zé'), (113,'Nome');
    create table public.links(patient_unit_id bigint primary key,patient_id bigint,unit_id bigint,
      unit_code text,settlement_state text,clinicorp_url text,settled_at timestamptz);
    insert into public.links select id,id,1,'sorocaba','open',null,null from public.patients;
    update public.links set settlement_state='settled', settled_at=now() where patient_id=112;
    update public.links set settlement_state='requested' where patient_id=113;
    insert into public.links values(114,111,2,'salto_de_pirapora','requested',null,null);
    alter table public.links enable row level security;
    create policy members on public.links for select to authenticated
      using (unit_id = current_setting('test.unit')::int or current_setting('test.unit')='0');
    create view public.patient_settlement_status with (security_invoker=true) as select * from public.links;
    create view public.patient_directory with (security_invoker=true) as
      select l.*, p.full_name,'Teste'::text unit_name,null::text cpf,null::text treatment,null::text payment_method,
        null::numeric plan_amount,false tax_receipt_ir,null::text invoice_frequency,false invoice_disabled
      from public.links l join public.patients p on p.id=l.patient_id;
    grant select on all tables in schema public to authenticated;
  `);
  await db.exec(migration);
  await db.exec(migration);
  await db.exec("set role anon");
  await assert.rejects(page(), {code:"42501"});
  await db.exec("reset role; set role authenticated; set test.unit='1'");
  const first = await page();
  assert.equal(first.length, 50);
  assert.equal(first[0].full_name, "Ângela");
  assert.equal(first[0].total_count, 111);
  assert.equal((await page(null, "open", "  ANGELA ")).length, 1);
  assert.equal((await page(null, "open", "%")).length, 0);
  assert.equal((await page(null, "open", "", 50))[0].patient_unit_id, 50);
  assert.equal((await page(null, "open", "", 100)).length, 11);
  assert.equal((await page(null, "requested"))[0].patient_unit_id, 113);
  assert.equal((await page(null, "settled"))[0].patient_unit_id, 112);
  assert.equal((await page("salto_de_pirapora", "all")).length, 0);
  await db.exec("set test.unit='0'");
  assert.deepEqual((await page(null, "all", "angela")).map(r=>r.patient_unit_id), [111,114]);
  assert.equal((await page("salto_de_pirapora","requested"))[0].patient_unit_id, 114);
  assert.equal((await page("sorocaba","requested"))[0].patient_unit_id, 113);
  console.log("Patient directory passed. Pagination, literal and accent-insensitive search, per-unit settlement, RLS, repeatable migration.");
} finally {
  await db.close();
}
