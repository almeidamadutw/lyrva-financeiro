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
    create table collection_interactions(id bigint,unit_id bigint,performed_by uuid,channel text,outcome text,occurred_at timestamptz,collection_case_id bigint);
    create table private.ra_events(actor uuid,happened timestamptz,agreement text,action text,details jsonb);
    create table private.ra_records(id text,unit_id bigint);
    create table private.collection_notice_events(actor_id uuid,unit_id bigint,occurred_at timestamptz,kind text,case_id bigint);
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
      (1,1,'${actor}','call','promise','2026-12-01 02:59Z',100),
      (2,1,'${actor}','call','promise','2026-12-01 03:00Z',100),
      (3,1,'${actor}','call','promise','2026-12-02 02:00Z',100),
      (4,1,'${actor}','call','promise','2027-01-01 03:00Z',100),
      (5,1,'${actor}','system','promise','2026-12-10 03:00Z',100),
      (6,2,'${actor}','call','promise','2026-12-10 03:00Z',100),
      (7,1,'${other}','call','promise','2026-12-10 03:00Z',100),
      (8,1,'${support}','call','promise','2026-12-10 03:00Z',100),
      (9,1,'${actor}','call','renegotiated','2026-12-10 03:00Z',100),
      (10,1,'${actor}','call','renegotiated','2026-12-10 03:00Z',100),
      (11,1,'${actor}','call','contact','2026-12-13 03:00Z',100),
      (12,1,'${actor}','call','no_contact','2026-12-13 03:00Z',101),
      (13,1,'${actor}','call','protest','2026-12-13 03:00Z',102),
      (14,1,'${actor}','system','protest','2026-12-13 03:00Z',103);
    insert into private.ra_records values ('one',1);
    insert into private.ra_events values ('${actor}','2026-12-10 03:00Z','one','close','{}');
    insert into private.patient_termination_history values ('{"updated_at":"2026-12-11T03:00Z","updated_by":"${actor}","unit_id":1,"reason":"omit this"}',1);
    insert into financial_tasks values (1,1,'pending'),(2,1,'pending');
  `);
  const sql = await readFile(new URL("../supabase/migrations/20261223142141_lyvra_hub_team_metrics.sql", import.meta.url), "utf8");
  await db.exec(sql);
  await db.exec(sql);
  const migration = await readFile(new URL("../supabase/migrations/20261223185726_collection_metrics.sql", import.meta.url), "utf8");
  const baseline = (await db.query(query,args)).rows[0].value;
  await db.exec(migration);
  assert.deepEqual((await db.query(query,args)).rows[0].value,baseline);
  await db.exec(`
    insert into collection_interactions
      select 14 + row_number() over (),1,'${actor}',c.channel,o.outcome,'2026-12-14 03:00Z',104
      from unnest(array['call','whatsapp','email','in_person','system']) c(channel)
      cross join unnest(array['contact','no_contact']) o(outcome);
    insert into collection_interactions values
      (25,1,'${actor}','whatsapp','contact','2026-12-14 04:00Z',105),
      (26,1,'${actor}','email','promise','2026-12-14 04:00Z',106),
      (27,1,'${actor}','system','note','2026-12-14 04:00Z',107),
      (28,1,'${actor}','system','protest','2026-12-15 04:00Z',108),
      (29,1,null,'system','protest','2026-12-15 04:00Z',109),
      (30,1,'${actor}','system','protest','2026-12-16 04:00Z',110),
      (31,1,'${support}','system','protest','2026-12-16 04:00Z',111);
    insert into private.collection_notice_events values
      ('${actor}',2,'2026-12-15 04:00Z','protested',108),
      ('${actor}',1,'2026-12-16 04:00:00.001Z','protested',110);
  `);
  await db.exec(migration);
  assert.deepEqual((await db.query("select last_id::int from lyvra_metrics.collection_cutoff")).rows,[{last_id:14}]);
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
  await assert.rejects(db.query("select * from lyvra_metrics.collection_cutoff"),{code:"42501"});
  for (const [index, invalid, code] of [[0,"other","PT403"],[1,null,"PT403"],[1,"x".repeat(43),"PT403"],[2,[],"22023"],[2,["all"],"22023"],[3,[],"22023"],[5,"2027-01-02","22023"]]) {
    await assert.rejects(db.query(query,args.with(index,invalid)),{code});
  }
  const data = (await db.query(query,args)).rows[0].value;
  assert.deepEqual(data.filter(e=>e.day<"2026-12-14").map(e=>[e.day,e.action,e.count]), [
    ["2026-12-01","Promessa registrada",2],
    ["2026-12-10","Renegociação concluída",1],
    ["2026-12-11","Distrato cadastrado",1],
    ["2026-12-12","Tarefa concluída",1],
    ["2026-12-13","Contato de cobrança registrado",1],
    ["2026-12-13","Protesto registrado",1],
    ["2026-12-13","Tentativa sem contato",1],
  ]);
  const actions = data.filter(e=>e.day==="2026-12-14");
  assert.equal(actions.length,9);
  for (const channel of ["Ligação","WhatsApp","E-mail","Presencial"]) {
    assert.equal(actions.find(e=>e.action==="Contato de cobrança registrado · "+channel)?.count,channel==="WhatsApp"?2:1);
    assert.equal(actions.find(e=>e.action==="Tentativa sem contato · "+channel)?.count,1);
  }
  assert.equal(actions.find(e=>e.action==="Promessa registrada")?.count,1);
  assert.deepEqual(data.filter(e=>e.day>="2026-12-15").map(e=>[e.day,e.action,e.count]),[
    ["2026-12-15","Protesto registrado",1],
    ["2026-12-16","Protesto atualizado",1],
  ]);
  assert.equal(Date.parse(data[0].lastAt), Date.parse("2026-12-02T02:00Z"));
  assert.ok(data.every(e=>e.unit==="salto" && e.subject===actor && Object.keys(e).length===6));
  assert.deepEqual((await db.query(query,args.with(3,[support]))).rows[0].value,[]);
  await db.exec(`
    reset role;
    create table private.finance_routine_events(actor_id uuid,unit_id bigint,recorded_at timestamptz,version integer);
    create table private.collection_reviews(actor_id uuid,unit_id bigint,recorded_at timestamptz);
    insert into private.finance_routine_events values
      ('${actor}',1,'2026-12-23 14:00Z',1),('${actor}',1,'2026-12-23 14:02Z',2),
      ('${other}',1,'2026-12-23 14:04Z',3),('${actor}',1,'2026-12-23 15:04Z',5);
    insert into private.collection_reviews values
      ('${actor}',1,'2026-12-23 14:05Z'),('${actor}',2,'2026-12-23 14:05Z');
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261223190625_routine_metrics.sql",import.meta.url),"utf8"));
  await db.exec("set role anon");
  const latest=(await db.query(query,args)).rows[0].value;
  assert.deepEqual(latest.filter(e=>e.day<"2026-12-23"),data);
  assert.deepEqual(latest.filter(e=>e.day==="2026-12-23").map(e=>[e.action,e.count]).sort(),[
    ["Análise de boleto registrada",1],["Rotina financeira concluída",1],
  ]);
  await db.exec("set role authenticated");
  await assert.rejects(db.query(query,args),{code:"42501"});

  // Activity dimensions never reveal raw labels. Existing aggregates still
  // count once even when a newer row has a channel, an outcome and an area.
  await db.exec(`
    reset role;
    alter table financial_tasks add column kind text;
    alter table private.finance_routine_events add column key text;
    alter table private.collection_notice_events add column channel text;
    alter table private.checkout_events add column new_value text;
    create table private.payment_reminder_dispatches (
      requested_by uuid,unit_id bigint,created_at timestamptz,dispatch_origin text,
      opt_in_confirmed_at timestamptz,daily_authorization_id uuid,fallback_for uuid,status text
    );
    create table public.audit_logs(actor_user_id uuid,unit_id bigint,occurred_at timestamptz,
      table_name text,action text,old_data jsonb,new_data jsonb);
    create table public.import_runs(created_by uuid,unit_id bigint,completed_at timestamptz,
      file_name text,duplicate_rows integer,status text,imported_rows integer,created_at timestamptz);
    create table private.monthly_closing_events(actor_id uuid,unit_id bigint,recorded_at timestamptz,action text);
    create table private.month_basis(actor uuid,unit_id bigint,recorded_at timestamptz,revision int);
    create table private.ap_positions(actor uuid,unit_id bigint,recorded_at timestamptz);
    create table private.ap_checks(actor uuid,unit_id bigint,recorded_at timestamptz,ref text);
    create function private.queue_due_reminder_payments(bigint,text,date) returns integer language sql as
      $$ select case when $1=1 and $2='salto_de_pirapora' then 1 else 0 end $$;
  `);
  const details = await readFile(new URL("../supabase/migrations/20261228134000_lyvra_team_activity_details.sql",import.meta.url),"utf8");
  await db.exec(details);
  await db.exec(details);
  const fetchRows=async()=>(await db.query(query,args)).rows[0].value;
  const upgraded=await fetchRows();
  const total=rows=>rows.reduce((n,r)=>n+r.count,0);
  assert.equal(total(upgraded),total(latest));
  assert.ok(upgraded.every(r=>r.area && r.subject===actor && r.unit==="salto"));
  assert.ok(upgraded.filter(r=>r.day<"2026-12-14").every(r=>!r.channel));
  assert.equal(upgraded.find(r=>r.day==="2026-12-01").outcome,"promessa");
  assert.equal(upgraded.find(r=>r.outcome==="conversa_realizada" && r.channel==="whatsapp").count,2);
  const check="select public.request_reminder_payment_refresh($1,'salto_de_pirapora',current_date) as ok";
  await db.exec("set role anon");
  await assert.rejects(db.query(check,[1]),{code:"42501"});
  await assert.rejects(db.query("select * from lyvra_metrics.payment_checks"),{code:"42501"});
  await assert.rejects(db.query(query,args.with(1,"x".repeat(43))),{code:"PT403"});
  await db.exec("set role authenticated");
  assert.equal((await db.query(check,[0])).rows[0].ok,false);
  for(let i=0;i<2;i++)assert.equal((await db.query(check,[1])).rows[0].ok,true);
  await assert.rejects(db.query("select * from lyvra_metrics.payment_checks"),{code:"42501"});
  await db.exec("reset role");
  assert.deepEqual((await db.query("select actor,task_id::int from lyvra_metrics.payment_checks")).rows,[{actor,task_id:1}]);
  const date="2026-12-26 12:00Z";
  const base=`'${actor}',1,'${date}'`;
  const checkout=randomUUID();
  await db.exec(`
    update lyvra_metrics.payment_checks set happened='${date}';
    insert into private.payment_reminder_dispatches values
      (${base},'pilot',now(),null,null,'accepted'),
      (${base},'pilot',now(),null,'${randomUUID()}','read'),
      (${base},'daily',null,'${randomUUID()}',null,'delivered'),
      ('${support}',1,'${date}','pilot',now(),null,null,'read');
    insert into private.monthly_closing_events values
      (${base},'close'),(${base},'reopen'),('${other}',1,'${date}','close');
    insert into private.month_basis values (${base},1),(${base},2);
    insert into private.ap_checks values (${base},'omit this'),(${base},null);
    insert into private.ap_positions values (${base});
    insert into private.checkout_estimates values ('${checkout}',1);
    insert into private.checkout_events values
      ('${actor}','${date}','stage','${checkout}','closed'),
      ('${actor}','${date}','contract','${checkout}','signed');
    insert into private.collection_notice_events values
      (${base},'sent',500,'email'),(${base},'replied',500,'email');
    insert into private.finance_routine_events values
      (${base},1,'payables'),(${base},2,'payables'),(${base},3,'payables');
    insert into patient_units values ('${actor}',1,'${date}','manual');
    insert into import_runs values
      (${base},'cadastro manual',0,'completed',1,'${date}'),
      (${base},'omit this',0,'partial',150,'${date}'),
      (${base},'omit this',0,'failed',0,'${date}');
    insert into public.audit_logs values
      (${base},'professional_pay_profiles','UPDATE','{}','{"archived_at":"2026-12-26","name":"omit this"}'),
      (${base},'financial_tasks','UPDATE','{}','{"archived_at":"2026-12-26"}');
    insert into public.collection_interactions values (202,1,'${actor}','whatsapp','promise','${date}',890);
    set role anon;
  `);
  const current=await fetchRows();
  const added=current.filter(r=>r.day==="2026-12-26");
  const addedLabels=[
    "Atualização de pagamento solicitada","Envio manual de lembrete solicitado",
    "Mês fechado","Mês reaberto","Base do mês registrada","Base do mês ajustada",
    "Compra do STERYA conferida","Conferência de compra reaberta","Posição de contas a pagar importada",
    "Checkout fechado","Contrato marcado como assinado","Envio de carta de AR registrado",
    "Resposta à carta de AR registrada","Contas a pagar conferidas","Paciente cadastrado",
    "Importação de cadastros concluída","Profissional arquivado","Promessa registrada",
  ];
  assert.deepEqual(added.map(r=>r.action).sort(),addedLabels.sort());
  assert.equal(total(current),total(latest)+addedLabels.length);
  assert.equal(added.find(r=>r.outcome==="promessa").channel,"whatsapp");
  assert.equal(added.find(r=>r.area==="Cartas de AR"&&r.outcome==="conversa_realizada").channel,"email");
  assert.ok(!JSON.stringify(current).includes("omit this"));
  assert.ok(current.every(r=>Object.keys(r).every(k=>["action","area","day","count","lastAt","subject","unit","channel","outcome"].includes(k))));
  assert.deepEqual((await db.query(query,args.with(3,[support]))).rows[0].value,[]);
  await db.exec("reset role; update private.payment_reminder_dispatches set status='read'; set role anon");
  assert.deepEqual(await fetchRows(),current);
  await db.exec("set role authenticated");
  await assert.rejects(db.query(query,args),{code:"42501"});
  console.log("LYVRA • Métricas do Hub verificadas com eventos de teste.");
} finally { await db.close(); }
