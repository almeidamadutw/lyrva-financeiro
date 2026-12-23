// Isolated PostgreSQL with synthetic cases and no external integrations.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const path = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : "@electric-sql/pglite");
const db = new PGlite();
const migrations = new URL("../supabase/migrations/", import.meta.url);
const read = file => readFile(new URL(file,migrations),"utf8");
const actor = id => "00000000-0000-0000-0000-00000000000"+id;
const login = user => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${actor(user)}';`);
const query = async (ids, rpc="get_collection_followup") =>
  (await db.query("select * from public."+rpc+"($1::bigint[]) order by collection_case_id",[ids])).rows;
const denied = {code:"42501"};

try {
  await db.exec(await readFile(new URL("./fixtures/payment-reminder-due-day-schema.sql",import.meta.url),"utf8"));
  const boleto = await read("20261019170000_use_clinicorp_installment_payment_form.sql");
  await db.exec(boleto.slice(boleto.indexOf("CREATE OR REPLACE FUNCTION"),boleto.indexOf("REVOKE ALL")));
  await db.exec(`
    grant usage on schema private to authenticated;
    alter table profiles add role text default 'membro', add operational_area text default 'financeiro',
      add full_name text default 'Perfil sintético';
    insert into profiles(user_id,role,operational_area) values
      ('${actor(4)}','gestora','management'),('${actor(5)}','ceo','management'),
      ('${actor(6)}','suporte','support'),('${actor(7)}','membro','support'),
      ('${actor(8)}','suporte','financeiro'),('${actor(9)}','membro','financeiro');
    insert into profile_units values ('${actor(4)}',1),('${actor(5)}',1),('${actor(5)}',2),
      ('${actor(6)}',1),('${actor(7)}',1),('${actor(8)}',1),('${actor(1)}',4);

    alter table collection_cases add patient_unit_id bigint, add eligible_at date, add responsible_user_id uuid,
      add protested_at timestamptz, add notes text, add updated_at timestamptz default now();
    create table collection_interactions(
      id bigint primary key,unit_id bigint,collection_case_id bigint,performed_by uuid,channel text,
      outcome text,notes text default 'Observação sintética',occurred_at timestamptz,next_action_at timestamptz,
      voice_transcript text default 'Não publicar');
    create index on collection_cases(patient_unit_id);
    create index on collection_interactions(collection_case_id,occurred_at desc);
    select private.test_create_reminder_installment(n,(now() at time zone 'America/Sao_Paulo')::date-10,
      case n when 2 then 2 when 3 then 4 else 1 end) from generate_series(1,530) n;
    update patient_units set patient_id=1 where id=2;
    update payment_plans set patient_unit_id=1 where id=4;
    insert into collection_cases (id,unit_id,installment_id,status,patient_unit_id,eligible_at)
      select i.id,i.unit_id,i.id,'pending_contact',p.patient_unit_id,i.due_date+4
      from installments i join payment_plans p on i.payment_plan_id=p.id;
    update collection_cases set status='promise' where id in(1,5);
    update collection_cases set status='protested' where id=6;
    update collection_cases set status='closed' where id=7;
    update collection_cases set eligible_at=(now() at time zone 'America/Sao_Paulo')::date+1 where id=8;
    update installments set status='paid' where id=9;
    update installments set due_date=(now() at time zone 'America/Sao_Paulo')::date where id=10;
    update patient_units set is_active=false where id=11;
    update patient_units set settled_at=now() where id=12;
    update payment_plans set archived_at=now() where id=13;
    update payment_plans set payment_method='pix' where id in (14,15);
    update clinicorp_payment_snapshot set payment_form='PIX' where clinicorp_payment_id='installment-14';

    insert into collection_interactions(id,unit_id,collection_case_id,performed_by,channel,outcome,occurred_at,next_action_at)
    select i,u,c,case when a then '${actor(1)}'::uuid end,ch,result,
      '2026-01-02 02:59Z'::timestamptz + t*interval '1 second',
      case when result='promise' then '2026-02-10 12:00Z'::timestamptz end
    from (values
      (1,1,1,true,'call','contact',1),(2,1,1,true,'whatsapp','promise',2),
      (3,1,1,true,'call','note',3),(4,1,1,false,'system','note',4),
      (5,1,5,true,'email','payment_reported',1),(6,1,5,true,'call','note',2),
      (7,1,6,true,'call','contact',1),(8,1,6,true,'in_person','no_contact',1),
      (9,1,6,true,'call','renegotiated',2),(10,1,6,true,'call','protest',3),
      (11,1,6,true,'system','protest',4),(12,1,6,false,'email','contact',5),
      (13,1,8,true,'call','contact',1),(14,1,16,true,'call','negotiation',1),
      (15,1,17,true,'system','note',1),(16,1,18,true,'call','renegotiated',1),
      (17,1,19,true,'system','contact',1),(18,1,20,true,'call','protest',1),
      (19,1,21,false,'call','contact',1),(20,1,22,true,'call','note',1),
      (21,2,1,true,'email','contact',20)
    ) as v(i,u,c,a,ch,result,t);
  `);
  await db.exec(await read("20261009105500_add_latest_collection_interactions_rpc.sql"));
  await db.exec(await read("20261109143056_collection_contact_context.sql"));
  await db.exec(await read("20261223124703_collection_portfolio_page.sql"));
  const file = (await readdir(migrations)).find(name => name.endsWith("_collection_followup.sql"));
  assert.ok(file);
  const migration = await read(file);
  await db.exec(migration);
  await db.exec(migration);
  await assert.rejects(query([1]),denied);
  for (const role of ["anon","service_role"]) {
    await db.exec("reset role; set role "+role);
    await assert.rejects(query([1]),denied);
  }
  for (const user of [3,6,7,8,9]) {
    await login(user);
    await assert.rejects(query([1]),denied);
  }
  await login(1);
  await assert.rejects(db.query("select * from public.collection_interactions"),denied);
  const batch=Array.from({length:500},(_,i)=>i+31);
  assert.equal((await query(batch)).length,500);
  await assert.rejects(query([...batch,1]),{code:"22023"});
  await assert.rejects(query(null),{code:"22023"});
  assert.deepEqual(await query([]),[]);
  const ids=Array.from({length:26},(_,i)=>i+1);
  const rows=await query([...ids,1,999]);
  const pages=await db.query(`select id from public.get_collection_portfolio_page(null,'one',0,300)
    where id<=26 and is_eligible union all
    select id from public.get_collection_portfolio_page(null,'multiple',0,300)
    where id<=26 and is_eligible order by id`);
  assert.deepEqual(rows.map(r=>r.collection_case_id),pages.rows.map(r=>r.id));
  const byId=id=>rows.find(r=>r.collection_case_id===id);
  const first=byId(1);
  assert.equal(first.latest_interaction.id,4);
  assert.equal(first.latest_interaction.notes,"Observação sintética");
  assert.equal(first.last_action_outcome,"promise");
  assert.equal(first.last_action_next_at.toISOString(),"2026-02-10T12:00:00.000Z");
  assert.deepEqual(Object.keys(first.last_collection).sort(),
    ["channel","collection_case_id","id","occurred_at","outcome","performed_by"]);
  assert.equal(first.last_collection.id,2);
  assert.equal(first.last_collection.channel,"whatsapp");
  assert.equal(first.last_collection.performed_by,actor(1));
  assert.equal(new Date(first.last_collection.occurred_at).toISOString(),"2026-01-02T02:59:02.000Z");
  assert.doesNotMatch(JSON.stringify(rows),/Não publicar/);
  assert.equal(byId(5).last_collection.id,5);
  assert.equal(byId(5).last_action_outcome,"payment_reported");
  assert.equal(byId(5).last_action_next_at,null);
  assert.equal(byId(6).last_collection.id,8);
  assert.equal(byId(6).last_collection.channel,"in_person");
  for (const id of [17,18,19,20,21,22]) assert.equal(byId(id).last_collection,null);
  // The patient's sibling is not part of this batch. Only the stage is shared.
  const [sibling]=await query([4]);
  assert.equal(sibling.has_patient_contact,true);
  assert.equal(sibling.patient_contact_outcome,"promise");
  assert.equal(sibling.last_action_next_at,null);
  assert.equal(sibling.last_collection,null);
  assert.equal(sibling.latest_interaction,null);
  const {last_collection: last,...context}=byId(16);
  assert.equal(last.outcome,"negotiation");
  assert.deepEqual(context,(await query([16],"get_collection_contact_context"))[0]);

  await login(2);
  const other=await query([1,2,4]);
  assert.equal(other.length,1);
  assert.equal(other[0].collection_case_id,2);
  assert.equal(other[0].has_patient_contact,false);
  await login(4);
  assert.deepEqual((await query([1,2])).map(r=>r.collection_case_id),[1]);
  await login(5);
  assert.deepEqual((await query([1,2])).map(r=>r.collection_case_id),[1,2]);
  await db.exec("reset role; update units set is_active=false where id=2; update collection_cases set status='paid' where id=1");
  await login(5);
  assert.deepEqual(await query([1,2]),[]);
  assert.equal((await query([4]))[0].has_patient_contact,false);
  console.log("Collection follow-up passed. Roles, unit scope, eligibility, batch limit, history and contact dates.");
} finally {
  await db.close();
}
