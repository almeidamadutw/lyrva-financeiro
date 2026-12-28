// PostgreSQL local e dados sintéticos. O teste nunca consulta o Clinicorp ou o STERYA.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile,readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { flowFor, payableSchema } from "../lib/payables.ts";

const modulePath=process.env.LYVRA_PGLITE_MODULE;
const { PGlite }=await import(modulePath?pathToFileURL(modulePath).href:"@electric-sql/pglite");
const db=new PGlite();
const migrations=new URL("../supabase/migrations/",import.meta.url);
const source=file=>readFile(new URL(file,migrations),"utf8");
const scalar=async (sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
const actor=n=>"00000000-0000-0000-0000-00000000000"+n;
const admin=sql=>db.exec("reset role; "+sql);
const login=n=>admin("set role authenticated; set request.jwt.claim.sub='"+actor(n)+"'");
const worker=()=>admin("set role service_role");
const denied={code:"42501"},conflict={code:"40001"},invalid={code:"22023"};
const sor="sorocaba",sal="salto_de_pirapora",today="2027-01-31",month="2027-01-01";
const report=async (unit=null,change=null,period=month)=>{
  const result=await scalar("select public.accounts_payable($1,$2,$3)",
    [period,unit,change===null?null:JSON.stringify(change)]);
  payableSchema.parse(result);
  return result;
};
const first=async (unit=sor,change=null)=>(await report(unit,change)).units[0];
const claim=(unit=sor)=>scalar("select public.claim_payable_reports($1)",[unit]);
const finish=(job,data,retry=1800)=>scalar("select public.finish_payable_reports($1,$2,$3)",
  [job.token,JSON.stringify(data),retry]);
const queue=async (sql="")=>{
  await admin("update private.ap_feeds set next_try=null where unit_id=1; "+sql);
  await worker();
  return claim();
};
const flow={today,in7:25100,out7:50100,in30:150000,out30:190000};
const costs=[
  {day:today,kind:"variable",category:"Material",cents:4200,count:2},
  {day:today,kind:"unknown",category:"Material",cents:800,count:1},
  {day:month,kind:"fixed",category:"Sede",cents:90000,count:1},
];
const expenses=[
  {day:today,category:"Material",cents:5000,competence:month},
  {day:month,category:"Sede",cents:90000,competence:month},
];
const purchase={id:randomUUID(),code:"PED-OO12",reference:"A-1/2",date:today,status:"comprado"};
const older={...purchase,id:randomUUID(),code:"PED-OO11",date:month,status:"recebido",reference:null};
const purchases=[older,purchase];
const bill={id:"A1",supplier:"Material sintético",category:"Insumos",due:today,kind:"variable",
  cents:43321,interestCents:99,penaltyCents:null};
const position=(revision,items=[bill])=>({action:"position",revision,items});
const check=(revision,ref,id=purchase.id)=>({action:"check",revision,ref,id});

async function section(file,begin,end){
  const body=await source(file),i=body.indexOf(begin),j=body.indexOf(end,i+begin.length);
  assert.ok(i>=0&&j>i,begin);
  await db.exec(body.slice(i,j));
}

try{
  await db.exec(await readFile(new URL("./fixtures/payment-reminder-due-day-schema.sql",import.meta.url),"utf8"));
  await db.exec(`
    grant usage on schema private to authenticated,service_role;
    drop function private.has_unit_access(bigint);
    alter table public.profiles add role text default 'membro', add operational_area text default 'financeiro',
      add full_name text default 'Financeiro de teste';
    insert into profiles values
      ('${actor(4)}',true,'gestora','management','Gestão de teste'),
      ('${actor(5)}',true,'ceo','management','Direção de teste'),
      ('${actor(6)}',true,'suporte','support','Suporte'),
      ('${actor(7)}',true,'membro','none','Fora do financeiro'),
      ('${actor(8)}',true,'gestora','support','Gestora sem acesso'),
      ('${actor(9)}',true,'membro','financeiro','Sem vínculo');
    insert into profile_units values ('${actor(4)}',1),('${actor(5)}',1),('${actor(5)}',2),
      ('${actor(5)}',3),('${actor(6)}',1),('${actor(7)}',1),('${actor(8)}',1);
    alter table private.clinicorp_sync_control add enabled boolean default true;
    create table private.clinicorp_sync_unit_limits(
      unit_id bigint primary key,reminder_source_reserved_until timestamptz,
      consecutive_failures integer,next_source_at timestamptz);
  `);
  await section("20260915143000_separate_operational_areas_and_support_access.sql",
    "create or replace function private.has_unit_access(","create or replace function private.can_view_management_data(");
  await section("20261223130754_checkout_review.sql","create table if not exists private.checkout_sources",
    "create table if not exists private.checkout_windows");
  await section("20261223130754_checkout_review.sql","create or replace function private.checkout_units()",
    "create or replace function private.get_checkout_review");
  await section("20261223164438_clinicorp_month_books.sql","create table if not exists private.clinicorp_month_books",
    "create or replace function private.claim_month_book(");
  await section("20261223165147_finance_book.sql","create table if not exists private.month_basis",
    "create or replace function private.mc_finance(");
  await db.exec(`
    set test.clock = '2027-02-01 02:59:30Z';
    insert into private.checkout_sources(unit_id,business) values (1,'101'),(2,'202'),(3,'303');
    insert into private.month_basis(unit_id,period,revision,actor,opening_cents,extra_cents,excluded_cents)
    values (1,'${month}',1,'${actor(4)}',2000,0,0),(1,'${month}',2,'${actor(4)}',2300,0,0);
  `);
  await db.query(`insert into private.clinicorp_month_books(unit_id,period,through_day,checked_at,payload)
    values (1,$1,$2,current_setting('test.clock')::timestamptz,$3)`,
    [month,today,JSON.stringify({outCents:95000,inCents:180000,expenses})]);
  const file=(await readdir(migrations)).find(name=>name.endsWith("_accounts_payable.sql"));
  assert.ok(file);
  // Fim do mês em São Paulo. O relógio muda apenas nesta instância em memória.
  const partialSql=(await readdir(migrations)).find(name=>name.endsWith("_payable_partial_forecast.sql"));
  const sql=(await source(file)+'\n'+await source(partialSql)).replaceAll("clock_timestamp()","current_setting('test.clock')::timestamptz")
    .replaceAll("now()","current_setting('test.clock')::timestamptz");
  await db.exec(sql);
  await db.exec(sql);
  for(const role of ["anon","authenticated","service_role"]){
    await admin("set role "+role);
    await assert.rejects(report(),denied);
    for(const table of ["ap_feeds","ap_checks","ap_positions","ap_costs"]){
      await assert.rejects(scalar("select count(*) from private."+table),denied);
    }
    if(role!=="service_role"){
      await assert.rejects(claim(),denied);
      await assert.rejects(finish({token:randomUUID()},{}),denied);
    }
  }
  for(const n of [3,6,7,8,9]){
    await login(n);
    await assert.rejects(report(),denied);
    await assert.rejects(report(sor,position(0)),denied);
  }
  await login(5);
  const root=await report();
  assert.equal(root.today,today);
  assert.equal(root.month,month);
  assert.deepEqual(root.units.map(u=>u.code).sort(),[sal,sor]);
  await assert.rejects(report("other_test"),denied);
  for(const date of ["2025-12-01","2027-02-01","2027-01-02",null]){
    await assert.rejects(report(sor,null,date),invalid);
  }
  await assert.rejects(report(null,position(0)),invalid);
  assert.equal((await first(sal)).cashCents,null);
  const managed=await first();
  assert.equal(managed.cashCents,87300);
  assert.equal(managed.paidCents,95000);
  assert.deepEqual(managed.paidRows,expenses);
  assert.deepEqual(managed.purchases,[]);
  assert.equal(managed.forecast,null);
  assert.equal(managed.position,null);
  assert.equal(managed.costs,null);
  await login(4);
  assert.equal((await first()).cashCents,87300);
  await assert.rejects(report(sal),denied);
  await login(1);
  assert.equal((await first()).cashCents,null);
  assert.equal((await report()).units.length,1);
  await assert.rejects(report(sal,position(0)),denied);
  await assert.rejects(claim(),denied);

  const batch=Array.from({length:1001},(_,i)=>({...bill,id:String(i+1)}));
  batch[0]={...bill,id:"B".repeat(100),category:"A".repeat(120),due:"2100-12-31",
    cents:99999999999,interestCents:0,penaltyCents:99999999999};
  for(const change of [position(0,[]),position(0,[bill,bill]),position(0,[bill,{...bill,id:" a1 ",due:month}]),
    position(0,batch),position(-1),{...position(0),actor:actor(4)},
    ...[{due:"2027-02-29"},{due:"1989-12-31"},{due:"2101-01-01"},{id:"X".repeat(101)},
      {id:null},{supplier:""},{supplier:"A".repeat(120)+" "},{category:"\t"},{kind:"undefined"},{cents:0},{cents:1.5},
      {cents:100000000000},{cents:"400"},{interestCents:-1},{penaltyCents:0.001},
      {penaltyCents:undefined},{other:true}].map(delta=>position(0,[{...bill,...delta}]))]){
    await assert.rejects(report(sor,change),invalid);
  }
  assert.equal((await first()).position,null);
  const imported=await first(sor,position(0));
  assert.equal(imported.position.revision,1);
  assert.equal(imported.position.actor,"Financeiro de teste");
  assert.deepEqual(imported.position.items,[bill]);
  assert.equal((await first(sor,position(1))).imports.length,1);
  await assert.rejects(report(sor,position(0)),conflict);
  await login(4);
  const two=[bill,{...bill,id:"A2"}];
  const revised=await first(sor,position(1,two));
  assert.deepEqual(revised.position.items,two);
  assert.equal(revised.position.revision,2);
  assert.deepEqual(revised.imports.map(h=>[h.revision,h.count,h.actor]),[
    [2,2,"Gestão de teste"],[1,1,"Financeiro de teste"],
  ]);
  assert.equal(revised.cashCents,87300);
  assert.equal(revised.paidCents,95000);
  await login(2);
  assert.equal((await first(sal)).position,null);
  await assert.rejects(report(sor),denied);
  const salto=(await first(sal,position(0,batch.slice(0,1000)))).position;
  assert.equal(salto.revision,1);
  assert.equal(salto.items.length,1000);
  assert.deepEqual(salto.items[0],batch[0]);

  await worker();
  assert.equal(await claim("other_test"),null);
  const job=await claim();
  assert.equal(job.today,today);
  assert.equal(job.period,month);
  assert.equal(job.business,"101");
  assert.equal(job.cutoff,today);
  assert.equal(job.flow,true);
  assert.equal(await claim(),null);
  assert.equal(await finish({token:randomUUID()},{}),false);
  const complete={flow,purchases,costs,requested:true};
  for(const delta of [{flow:{today,in7:null,out7:null,in30:null,out30:null}},{extra:true},{flow:{...flow,out30:1}},{flow:{...flow,today:month}},
    {flow:{...flow,in7:-2}},{flow:{...flow,patient:"privado"}},
    {purchases:[purchase,purchase]},{purchases:[{...purchase,date:"2027-02-01"}]},
    {purchases:[{...purchase,status:"aprovado"}]},{purchases:[{...purchase,note:"não permitido"}]},
    {purchases:[{...purchase,code:100}]},{purchases:[{...purchase,reference:101}]},
    {purchases:[{...purchase,reference:"Texto livre"}]},{costs:[{...costs[0],count:0}]},
    {costs:[{...costs[0],day:"2026-12-31"}]},{costs:[{...costs[0],kind:"other"}]}]){
    await assert.rejects(finish(job,{...complete,...delta}));
  }
  assert.equal(await finish(job,complete),true);
  assert.equal(await finish(job,complete),false);
  assert.equal(await claim(),null);
  await login(1);
  const loaded=await first();
  assert.deepEqual(loaded.position.items,two);
  assert.deepEqual(loaded.costs,costs);
  assert.equal(loaded.cashCents,null);
  assert.deepEqual(loaded.forecast,flow);
  assert.deepEqual(loaded.purchases.map(o=>o.id),[purchase.id,older.id]);
  assert.equal(loaded.purchases[0].revision,0);
  assert.equal(loaded.purchases[1].reference,null);
  assert.equal(loaded.purchasesError,false);
  assert.equal(loaded.forecastError,false);
  assert.equal(loaded.paidError,false);
  await login(2);
  assert.deepEqual((await first(sal)).purchases,[]);
  await assert.rejects(report(sal,check(0,"A-1")),invalid);
  await login(1);
  await assert.rejects(report(sor,check(0,null)),invalid);
  await assert.rejects(report(sor,check(0,"A-1",randomUUID())),invalid);
  await assert.rejects(report(sor,check(0,"Referência inválida")),invalid);
  const linked=(await first(sor,check(0," F-123/4 "))).purchases[0];
  assert.equal(linked.revision,1);
  assert.equal(linked.ref,"F-123/4");
  assert.equal(linked.actor,"Financeiro de teste");
  await assert.rejects(report(sor,check(0,"F-123/4")),conflict);
  await assert.rejects(report(sor,check(1,"F-456")),invalid);
  await login(4);
  const undone=(await first(sor,check(1,null))).purchases[0];
  assert.equal(undone.revision,2);
  assert.equal(undone.actor,"Gestão de teste");
  assert.equal(undone.ref,null);
  await assert.rejects(report(sor,check(2,null)),invalid);
  const retry=await queue("update private.ap_feeds set forecast_at=forecast_at-interval '4 hours'");
  assert.equal(retry.flow,true);
  assert.equal(retry.period,null);
  assert.equal(await finish(retry,{requested:true}),true);
  await login(1);
  const unavailable=await first();
  assert.equal(unavailable.forecastError,true);
  assert.equal(unavailable.purchasesError,true);
  assert.deepEqual(unavailable.forecast,flow);
  assert.equal(flowFor(unavailable,today),null);
  assert.deepEqual(unavailable.purchases,loaded.purchases.map((row,i)=>i?row:undone));
  await assert.rejects(report(sor,check(2,"F-222")),invalid);
  const recover=await queue();
  assert.equal(recover.flow,true);
  const received={...purchase,status:"recebido"};
  assert.equal(await finish(recover,{flow:{...flow,out30:null},purchases:[received],requested:true}),true);
  await login(1);
  const recovered=await first();
  assert.equal(recovered.forecastError,false);
  assert.equal(recovered.purchasesError,false);
  assert.deepEqual(flowFor(recovered,today),{...flow,out30:null});
  assert.equal(recovered.purchases[0].revision,2);
  assert.equal(recovered.purchases[0].status,"recebido");
  assert.equal(recovered.paidCents,95000);

  await admin(`
    update private.clinicorp_month_books set payload=payload||'{"incomeReview":{"flowCents":180001}}'::jsonb;
    update private.ap_feeds set purchases_at=current_setting('test.clock')::timestamptz-interval '25 hours';
  `);
  await login(4);
  assert.equal((await first()).cashCents,null);
  await assert.rejects(report(sor,check(2,"F-999")),invalid);
  await admin(`
    update private.clinicorp_month_books set payload=payload-'incomeReview',last_error='http';
  `);
  await login(4);
  const badBook=await first();
  assert.equal(badBook.cashCents,null);
  assert.equal(badBook.paidError,true);
  assert.equal(badBook.costs,null);
  assert.deepEqual(badBook.paidRows,expenses);
  const correction=await queue(`
    update private.ap_costs set captured=current_setting('test.clock')::timestamptz-interval '4 hours';
    update private.clinicorp_month_books set last_error=null,
      payload=jsonb_set(payload,'{expenses,0,category}','"Equipamentos"');
  `);
  assert.equal(correction.period,month);
  // A mesma soma com categoria divergente não pode passar na conciliação.
  assert.equal(await finish(correction,{purchases:[received],costs,requested:false}),true);
  await login(4);
  assert.equal((await first()).costs,null);
  const next=await queue();
  assert.equal(next.period,month);
  const aligned=costs.map(x=>x.category==="Material"?{...x,category:"Equipamentos"}:x);
  assert.equal(await finish(next,{purchases:[received],costs:aligned,requested:false}),true);
  await login(4);
  const synced=await first();
  assert.deepEqual(synced.costs,aligned);
  assert.equal(synced.paidCents,95000);
  assert.equal(synced.cashCents,87300);
  const blocked=await queue(`
    insert into private.clinicorp_sync_unit_limits values(1,'2027-02-01 04:00Z',0,null);
    update private.ap_feeds set forecast_error=true;
  `);
  assert.equal(blocked.flow,false);
  assert.equal(blocked.period,null);
  await admin("set test.clock='2027-02-01 03:05:00Z'");
  await worker();
  assert.equal(await finish(blocked,{purchases:[]}),false);
  await login(1);
  const newDay=await report(sor,position(2,two));
  assert.equal(newDay.today,"2027-02-01");
  assert.equal(flowFor(newDay.units[0],newDay.today),null);
  assert.equal(newDay.units[0].position.revision,3);
  assert.equal(newDay.units[0].paidCents,95000);
  await login(4);
  assert.equal((await first()).cashCents,null);
  await admin("update units set is_active=false where id=1");
  await login(4);
  await assert.rejects(report(),denied);
  await admin("");
  assert.equal(await scalar("select count(*)::int from private.ap_checks"),2);
  assert.equal(await scalar("select count(*)::int from private.ap_positions where unit_id=1"),3);
  assert.equal(await scalar("select count(*)::int from private.ap_positions where unit_id=2"),1);
  assert.equal(await scalar("select count(*)::int from public.message_events"),0);
  assert.equal(await scalar("select count(*)::int from public.financial_tasks"),0);
  console.log("Contas a pagar verificadas. Permissões, posições, previsões, custos, STERYA, histórico, falhas e reconciliação.");
} finally {await db.close();}
