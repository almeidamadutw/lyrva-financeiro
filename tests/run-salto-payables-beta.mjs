// PostgreSQL in memory, synthetic reports and a local pg_net/pg_cron double.
// The two collectors run in the same database, including overlapping leases.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const entry = process.env.LYVRA_PGLITE_MODULE;
const base = entry ? pathToFileURL(entry) : null;
const { PGlite } = await import(base?.href ?? "@electric-sql/pglite");
const { pgcrypto } = await import(base ? new URL("./contrib/pgcrypto.js",base).href : "@electric-sql/pglite/contrib/pgcrypto");
const db = new PGlite({extensions:{pgcrypto}});
const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`,import.meta.url),"utf8");
const install = await migration("20261229135238_salto_payables_beta");
const admin = (sql = "") => db.exec("reset role; " + sql);
const rows = async (sql,args=[]) => (await db.query(sql,args)).rows;
const scalar = async (sql,args) => Object.values((await rows(sql,args))[0])[0];
const denied = {code:"42501"};
const subject = "10000000-0000-4000-8000-000000000001";
const session = "20000000-0000-4000-8000-000000000002";
const hubKey = "a".repeat(64);
const service = () => admin("set role service_role");
const read = (unit="salto",args=[subject,session,hubKey]) =>
  scalar(`select public.get_${unit}_payables_beta($1,$2,$3)`,args);
const state = async (unit="salto") => {
  await admin();
  return (await rows(`select * from private.${unit}_xlsx_state`))[0];
};
const dispatch = async (unit="salto",probe=false) => {
  await admin();
  return scalar(`select private.dispatch_${unit}_xlsx($1)`,[probe]);
};
const send = async (unit="salto",probe=false) => {
  const id = await dispatch(unit,probe);
  assert.ok(id);
  const [call] = await rows("select * from net.calls where id=$1",[id]);
  assert.equal(call.url,"https://lyvrafinanceiro.com.br/api/clinicorp/"+unit);
  assert.equal(call.timeout_ms,200000);
  assert.deepEqual(call.body,{});
  const token = call.headers.Authorization.slice(7);
  assert.match(token,/^[a-f0-9]{64}$/);
  const s = await state(unit);
  assert.equal(s.request_id,id);
  assert.equal(s.latest,probe?"probe_queued":"queued");
  assert.equal(s.expires_at-s.requested_at,8*60000);
  assert.equal(JSON.stringify(s).includes(token),false);
  assert.equal(await dispatch(unit,probe),null);
  return token;
};
const claim = async (token,unit="salto") => {
  await service();
  return scalar(`select public.claim_${unit}_xlsx($1)`,[token]);
};
const finish = async (ticket,report,unit="salto") => {
  await service();
  return scalar(`select public.finish_${unit}_xlsx($1,$2)`,[ticket,JSON.stringify(report)]);
};
const due = () => admin("update private.salto_xlsx_state set next_try=null");
const arm = () => admin("update private.salto_xlsx_state set enabled=true,failures=0,next_try=null");
const start = async () => claim(await send());
const jobs = async () => {
  await admin();
  return rows("select jobname,schedule,command,active from cron.job order by jobid");
};

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema private;
    grant usage on schema private to anon,authenticated,service_role;
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create schema cron;
    create table cron.job(jobid bigserial primary key,jobname text unique,schedule text,
      command text,active boolean default true,username text default current_user);
    create function cron.schedule(text,text,text) returns bigint language sql as $$
      insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid
    $$;
    create function cron.alter_job(job_id bigint,schedule text default null,active boolean default null)
      returns void language sql as $$
        update cron.job j set schedule=coalesce($2,j.schedule),active=coalesce($3,j.active) where jobid=$1
      $$;
    create schema net;
    create table net.calls(id bigserial primary key,url text,headers jsonb,body jsonb,timeout_ms integer);
    create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer)
      returns bigint language plpgsql as $$
      declare req bigint;
      begin
        if current_setting('mock.refuse',true)='yes' then raise exception 'queue unavailable'; end if;
        insert into net.calls(url,headers,body,timeout_ms) values($1,$2,$3,$4) returning id into req;
        return req;
      end;
      $$;
    create schema auth;
    create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
    create table public.profiles(user_id uuid primary key,is_active boolean,role text,operational_area text);
    create table public.units(id integer primary key,code text unique,is_active boolean);
    create table public.profile_units(user_id uuid,unit_id integer);
    insert into auth.sessions values ('${session}','${subject}',null);
    insert into public.profiles values ('${subject}',true,'membro','invoices');
    insert into public.units values (1,'sorocaba',true),(2,'salto_de_pirapora',true);
    insert into public.profile_units values ('${subject}',1);
    set timezone='Pacific/Kiritimati';
  `);
  const hub = await migration("20261208133500_lyvra_hub_session");
  await db.exec(hub.split("create or replace function public.lyvra_hub_validate_identity(")[0]);
  await db.exec(`insert into private.lyvra_hub_sessions values (
    '${session}','${hubKey}',repeat('x',50),gen_random_uuid(),'${subject}',
    'membro','invoices',array['sorocaba'],now()+interval '1 hour',now()+interval '75 seconds',null)`);
  for (const file of ["20261228161641_sorocaba_xlsx_worker","20261228180939_sorocaba_beta_hub_support",
    "20261229132340_sorocaba_xlsx_auto_recovery"]) await db.exec(await migration(file));

  // Install while Sorocaba already has a request pending.
  await admin("update private.sorocaba_xlsx_state set enabled=true");
  const soToken = await send("sorocaba");
  const before = await state("sorocaba");
  const [soJob] = await jobs();
  await db.exec(install);
  await db.exec(install);
  assert.deepEqual(await jobs(),[soJob,{jobname:"lyvra_salto_xlsx",schedule:"2,12,22,32,42,52 * * * *",
    command:"select private.dispatch_salto_xlsx()",active:false}]);
  assert.deepEqual(await state("sorocaba"),before);
  assert.equal((await state()).enabled,false);
  assert.equal(await dispatch(),null);
  assert.equal(await scalar("select count(*) from net.calls"),1);
  assert.equal(await scalar("select count(*) from pg_class where relname in ('salto_xlsx_state','salto_xlsx_reports') and relrowsecurity"),2);
  for (const role of ["anon","authenticated","service_role"]) {
    await admin("set role "+role);
    for (const sql of ["select * from private.salto_xlsx_state","select * from private.salto_xlsx_reports",
      "update private.salto_xlsx_state set enabled=true","delete from private.salto_xlsx_reports where false",
      "select private.dispatch_salto_xlsx()","select private.dispatch_salto_xlsx(true)",
      "select private.end_salto_xlsx('success')"]) await assert.rejects(db.query(sql),denied);
    if (role!=="service_role") {
      await assert.rejects(read(),denied);
      await assert.rejects(db.query("select public.claim_salto_xlsx($1)",[soToken]),denied);
      await assert.rejects(db.query("select public.finish_salto_xlsx($1,'{}')",[soToken]),denied);
    }
  }
  const day = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
  const period = day.slice(0,7)+"-01";
  const empty = {today:day,period,unit:"salto_de_pirapora",enabled:false,latest:"disabled",
    requestedAt:null,completedAt:null,lastSuccess:null,nextTry:null,report:null};
  assert.deepEqual(await read(),empty);
  for (const args of [[session,session,hubKey],[subject,subject,hubKey],[subject,session,soToken]])
    await assert.rejects(read("salto",args),denied);
  // The service role represents the bridge after global support was checked.
  // A valid Sorocaba-only operational session is sufficient only through it.
  for (const change of ["update private.lyvra_hub_sessions set revoked_at=now()",
    "update private.lyvra_hub_sessions set lease_until=now()","delete from auth.sessions",
    "update auth.sessions set not_after=now()","update public.profiles set is_active=false",
    "delete from public.profile_units","update public.units set is_active=false where id=2"]) {
    await admin("begin; "+change+"; set role service_role");
    await assert.rejects(read(),denied);
    await db.exec("rollback");
  }

  const position = (name,cents) => ({
    items:[{account:name,supplier:null,category:"Teste",due:day,kind:"fixed",cents}],
    openCents:cents,paidCents:30,totalCents:cents+30,paidCount:1,missingSuppliers:1,
  });
  const soData=position("Conta A",100), saData=position("Conta B",200);
  const badProbe=await claim(await send("salto",true));
  assert.equal(badProbe.probe,true);
  assert.equal(await finish(badProbe.ticket,saData),false);
  const probe=await claim(await send("salto",true));
  assert.equal(await finish(probe.ticket,{probe:"ready"}),true);
  assert.equal((await read()).report,null);
  assert.equal(await dispatch(),null);
  assert.equal((await state()).next_try,null);
  assert.equal((await state()).failures,0);
  assert.deepEqual(await state("sorocaba"),before);

  // Simulate explicit approval and verify migration replay leaves it alone.
  await arm();
  await admin("update cron.job set active=true where jobname='lyvra_salto_xlsx'");
  const saToken = await send();
  const pending = await state();
  await db.exec(install);
  assert.equal((await jobs())[1].active,true);
  assert.deepEqual(await state(),pending);
  assert.equal(await claim(saToken,"sorocaba"),null);
  assert.equal(await claim(soToken),null);
  const so=await claim(soToken,"sorocaba"), sa=await claim(saToken);
  assert.equal(so.day,day);
  assert.equal(sa.day,day);
  assert.equal(sa.probe,undefined);
  assert.equal(await claim(saToken),null);
  assert.equal(await finish(so.ticket,soData),false);
  assert.equal(await finish(sa.ticket,saData,"sorocaba"),false);
  assert.equal(await finish(so.ticket,soData,"sorocaba"),true);
  const sorocabaRead=await read("sorocaba");
  assert.equal(sorocabaRead.report.openCents,100);
  assert.equal((await read()).report,null);
  assert.equal(await finish(sa.ticket,saData),true);
  assert.equal(await finish(sa.ticket,soData),false);
  const saved = await read();
  assert.deepEqual(Object.keys(saved).sort(),Object.keys(empty).sort());
  assert.deepEqual(saved.report,{...saData,period,capturedAt:saved.report.capturedAt});
  assert.equal(saved.latest,"success");
  assert.equal(Date.parse(saved.nextTry)-Date.parse(saved.requestedAt),55*60000);
  assert.equal(await dispatch(),null);
  const soState = await state("sorocaba");
  await admin("begin; update private.salto_xlsx_reports set period=period-interval '1 month'; set role service_role");
  assert.equal((await read()).report,null);
  await db.exec("rollback");
  await admin("begin; update private.salto_xlsx_reports set missing_suppliers=0; set role service_role");
  await assert.rejects(read(),{code:"22023"});
  await db.exec("rollback");

  // Losing the queue leaves the last report and any existing failures intact.
  await due();
  await admin("set mock.refuse='yes'");
  for (const minutes of [10,20,40,60,60]) {
    assert.equal(await dispatch(),null);
    const s=await state();
    assert.equal(s.history[0].retry_minutes,minutes);
    assert.equal(s.failures,0);
    assert.equal(s.enabled,true);
    assert.equal(await dispatch(),null);
    await admin(`update private.salto_xlsx_state set next_try=next_try-interval '${minutes} minutes'`);
  }
  await admin("set mock.refuse='no'");
  const staleToken=await send();
  await admin("update private.salto_xlsx_state set expires_at=clock_timestamp()-interval '1 second'");
  assert.equal(await claim(staleToken),null);
  assert.deepEqual((await read()).report,saved.report);
  await due();
  const recovered = await start();
  const revised = position("Conta C",300);
  assert.equal(await finish(recovered.ticket,revised),true);
  const recoveredRead=await read();
  assert.equal(recoveredRead.report.openCents,300);
  assert.equal((await state()).startup_failures,0);
  assert.equal(await scalar("select count(*) from private.salto_xlsx_reports"),1);

  for (const [index,bad] of [{...saData,missingSuppliers:0},{...saData,totalCents:5},{...saData,unit:"sorocaba"}].entries()) {
    await due();
    const run=await start();
    assert.equal(await finish(run.ticket,bad),false);
    const status=await read();
    assert.equal(status.latest,"invalid_report");
    assert.equal(status.enabled,index<2);
    assert.deepEqual(status.report,recoveredRead.report);
  }
  await due();
  assert.equal(await dispatch(),null);
  for (const error of ["login_required","challenge","authentication_failed","credentials_missing","wrong_unit"]) {
    await arm();
    const run=await start();
    assert.equal(await finish(run.ticket,{error}),true);
    assert.equal((await read()).enabled,false);
    assert.deepEqual((await read()).report,recoveredRead.report);
    await due();
    assert.equal(await dispatch(),null);
  }
  for (const change of ["enabled=false","day=day-1","expires_at=clock_timestamp()-interval '1 second'"]) {
    await arm();
    const run=await start();
    await admin("update private.salto_xlsx_state set "+change);
    assert.equal(await finish(run.ticket,saData),false);
    assert.deepEqual((await read()).report,recoveredRead.report);
  }
  await arm();
  const revoked=await start();
  await admin("update public.units set is_active=false where id=2");
  assert.equal(await finish(revoked.ticket,saData),false);
  assert.equal((await state()).latest,"wrong_unit");
  assert.equal((await state()).enabled,false);
  assert.equal(await dispatch("salto",true),null);
  await admin("update public.units set is_active=true where id=2");
  await db.exec(install);
  assert.equal((await state()).history.length,10);
  assert.deepEqual(await state("sorocaba"),soState);
  assert.deepEqual((await jobs())[0],soJob);
  await service();
  assert.deepEqual(await read("sorocaba"),sorocabaRead);
  assert.deepEqual((await read()).report,recoveredRead.report);
  console.log("Salto SQL OK · instalação inativa, diagnóstico, Hub, fila, recuperação e isolamento das duas unidades.");
} finally {
  await db.close();
}
