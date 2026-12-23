import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";

const { PGlite } = await import(process.env.LYVRA_PGLITE_MODULE || "@electric-sql/pglite");
const db = new PGlite();
const actor = randomUUID(), other = randomUUID(), support = randomUUID();
const token = randomBytes(32).toString("base64url");
const query = "select public.hub_team_metrics($1,$2,$3,$4,$5,$6) as value";
const args = ["lyvra", token, ["salto"], [actor], "2026-12-01", "2027-01-01"];
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema private;
    create schema auth;
    create schema hub_legacy_directory;
    create function auth.uid() returns uuid language sql as $$ select '${actor}'::uuid $$;
    create table hub_legacy_directory.credentials(app text,token_hash text);
    insert into hub_legacy_directory.credentials values ('lyvra',encode(sha256(convert_to('${token}','UTF8')),'hex'));
    create table profiles(user_id uuid,is_active boolean,role text,operational_area text);
    create table profile_units(user_id uuid,unit_id bigint);
    create table units(id bigint,code text,is_active boolean);
    create table collection_interactions(id bigint,unit_id bigint,performed_by uuid,channel text,outcome text,occurred_at timestamptz);
    create table private.ra_events(actor uuid,happened timestamptz,agreement text,action text,details jsonb);
    create table private.ra_records(id text,unit_id bigint);
    create table private.collection_notice_events(actor_id uuid,unit_id bigint,occurred_at timestamptz,kind text);
    create table private.checkout_events(actor uuid,changed_at timestamptz,field text,estimate_id uuid);
    create table private.checkout_estimates(id uuid,unit_id bigint);
    create table private.patient_termination_history(snapshot jsonb,revision int);
    create table private.invoice_deliveries(sent_by uuid,unit_id bigint,sent_at timestamptz);
    create table private.payment_reminder_payer_approvals(approved_by uuid,unit_id bigint,approved_at timestamptz);
    create table professional_attendance_history(snapshot jsonb,unit_id bigint,occurred_at timestamptz);
    create table professional_pay_rules(created_by uuid,unit_id bigint,created_at timestamptz);
    create table patient_units(created_by uuid,unit_id bigint,created_at timestamptz,source text);
    create table clinicorp_settlement_requests(requested_by uuid,unit_id bigint,requested_at timestamptz);
    create table financial_tasks(id bigint,unit_id bigint,status text);
    insert into units values (1,'salto_de_pirapora',true),(2,'sorocaba',true);
    insert into profiles values ('${actor}',true,'membro','financeiro'),('${other}',true,'gestora','management'),('${support}',true,'suporte','support');
    insert into profile_units values ('${actor}',1),('${actor}',2),('${other}',1),('${support}',1);
    insert into collection_interactions values
      (1,1,'${actor}','call','promise','2026-12-01 02:59Z'),
      (2,1,'${actor}','call','promise','2026-12-01 03:00Z'),
      (3,1,'${actor}','call','promise','2026-12-02 02:00Z'),
      (4,1,'${actor}','call','promise','2027-01-01 03:00Z'),
      (5,1,'${actor}','system','promise','2026-12-10 03:00Z'),
      (6,2,'${actor}','call','promise','2026-12-10 03:00Z'),
      (7,1,'${other}','call','promise','2026-12-10 03:00Z'),
      (8,1,'${support}','call','promise','2026-12-10 03:00Z'),
      (9,1,'${actor}','call','renegotiated','2026-12-10 03:00Z'),
      (10,1,'${actor}','call','renegotiated','2026-12-10 03:00Z');
    insert into private.ra_records values ('one',1);
    insert into private.ra_events values ('${actor}','2026-12-10 03:00Z','one','close','{}');
    insert into private.patient_termination_history values ('{"updated_at":"2026-12-11T03:00Z","updated_by":"${actor}","unit_id":1,"reason":"omit this"}',1);
    insert into financial_tasks values (1,1,'pending'),(2,1,'pending');
  `);
  const sql = await readFile(new URL("../supabase/migrations/20261223142141_lyvra_hub_team_metrics.sql", import.meta.url), "utf8");
  await db.exec(sql);
  await db.exec(sql);
  await db.exec(`
    update financial_tasks set status='completed' where id=1;
    set request.method='PATCH';
    set request.path='/financial_tasks';
    update financial_tasks set status='completed';
    update financial_tasks set status='pending' where id=2;
    update financial_tasks set status='completed' where id=2;
  `);
  assert.deepEqual((await db.query("select actor::text,task_id::int from lyvra_metrics.completed_tasks")).rows, [{actor,task_id:2}]);
  await db.exec("update lyvra_metrics.completed_tasks set happened='2026-12-12 08:00Z'");
  await db.exec("set role anon");
  await assert.rejects(db.query("select * from lyvra_metrics.completed_tasks"),{code:"42501"});
  for (const [index, invalid, code] of [[0,"other","PT403"],[1,null,"PT403"],[1,"x".repeat(43),"PT403"],[2,[],"22023"],[2,["all"],"22023"],[3,[],"22023"],[5,"2027-01-02","22023"]]) {
    await assert.rejects(db.query(query,args.with(index,invalid)),{code});
  }
  const data = (await db.query(query,args)).rows[0].value;
  assert.deepEqual(data.map(e=>[e.day,e.action,e.count]), [
    ["2026-12-01","Promessa registrada",2],
    ["2026-12-10","Renegociação concluída",1],
    ["2026-12-11","Distrato cadastrado",1],
    ["2026-12-12","Tarefa concluída",1],
  ]);
  assert.equal(Date.parse(data[0].lastAt), Date.parse("2026-12-02T02:00Z"));
  assert.ok(data.every(e=>e.unit==="salto" && e.subject===actor && Object.keys(e).length===6));
  assert.deepEqual((await db.query(query,args.with(3,[support]))).rows[0].value,[]);
  await db.exec("set role authenticated");
  await assert.rejects(db.query(query,args),{code:"42501"});
  console.log("LYVRA • Métricas do Hub verificadas com eventos de teste.");
} finally { await db.close(); }
