// Uses local PostgreSQL WASM with mocked pg_cron and pg_net. No external calls.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const entry = process.env.LYVRA_PGLITE_MODULE;
const base = entry ? pathToFileURL(entry) : null;
const { PGlite } = await import(base?.href ?? "@electric-sql/pglite");
const { pgcrypto } = await import(base ? new URL("./contrib/pgcrypto.js",base).href : "@electric-sql/pglite/contrib/pgcrypto");
const db = new PGlite({extensions:{pgcrypto}});
const sql = await readFile(new URL("../supabase/migrations/20261228161641_sorocaba_xlsx_worker.sql",import.meta.url),"utf8");
const recovery = await readFile(new URL("../supabase/migrations/20261229132340_sorocaba_xlsx_auto_recovery.sql",import.meta.url),"utf8");
const query = async (q,args=[]) => (await db.query(q,args)).rows;
const scalar = async (q,args) => Object.values((await query(q,args))[0])[0];
const admin = (cmd="") => db.exec("reset role; "+cmd);
const role = name => admin("set role "+name);
const status = async () => {
  await admin();
  return (await query("select * from private.sorocaba_xlsx_state"))[0];
};
const report = async () => {
  await admin();
  return query("select * from private.sorocaba_xlsx_reports order by period");
};
const dispatch = (probe=false) => scalar(probe
  ? "select private.dispatch_sorocaba_xlsx(true)" : "select private.dispatch_sorocaba_xlsx()");
const claim = async token => {
  await role("service_role");
  return scalar("select public.claim_sorocaba_xlsx($1)",[token]);
};
const finish = async (ticket,result) => {
  await role("service_role");
  return scalar("select public.finish_sorocaba_xlsx($1,$2)",[ticket,JSON.stringify(result)]);
};
const rearm = () => admin("update private.sorocaba_xlsx_state set next_try=null,enabled=true,failures=0");
const due = () => admin("update private.sorocaba_xlsx_state set next_try=null");
const send = async (probe=false) => {
  await admin();
  const id = await dispatch(probe);
  assert.ok(id);
  const [call] = await query("select * from net.calls where id=$1",[id]);
  assert.equal(call.url,"https://lyvrafinanceiro.com.br/api/clinicorp/sorocaba");
  assert.equal(call.timeout_milliseconds,200000);
  assert.deepEqual(call.body,{});
  assert.equal(call.headers["Content-Type"],"application/json");
  assert.match(call.headers.Authorization,/^Bearer [a-f0-9]{64}$/);
  const token = call.headers.Authorization.slice(7);
  const s = await status();
  assert.equal(s.request_id,id);
  assert.equal(s.latest,probe ? "probe_queued" : "queued");
  assert.equal(s.expires_at-s.requested_at,480000);
  assert.equal(s.token_hash.length,32);
  assert.equal(s.ticket_hash,null);
  assert.ok(!JSON.stringify(s).includes(token));
  assert.equal(await dispatch(),null);
  return token;
};
const start = async (probe=false) => {
  const token = await send(probe);
  const result = await claim(token);
  assert.deepEqual(Object.keys(result).sort(),probe ? ["day","probe","ticket"] : ["day","ticket"]);
  if (probe) assert.equal(result.probe,true);
  assert.match(result.ticket,/^[a-f0-9]{64}$/);
  assert.notEqual(result.ticket,token);
  assert.equal(await claim(token),null);
  const s = await status();
  assert.equal(s.latest,probe ? "probe_running" : "running");
  assert.equal(s.token_hash,null);
  assert.equal(s.ticket_hash.length,32);
  assert.ok(!JSON.stringify(s).includes(result.ticket));
  assert.equal(await dispatch(),null);
  return result;
};
const cleared = async latest => {
  const s = await status();
  assert.equal(s.latest,latest);
  assert.equal(s.history[0].status,latest);
  assert.equal(s.token_hash,null);
  assert.equal(s.ticket_hash,null);
  assert.equal(s.expires_at,null);
  return s;
};

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema private;
    create schema extensions;
    create extension pgcrypto with schema extensions;
    grant usage on schema private to anon,authenticated,service_role;
    create table public.units (code text primary key,is_active boolean);
    insert into public.units values ('sorocaba',false),('salto_de_pirapora',true);
    create schema cron;
    create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text,
      username text default current_user, active boolean default true);
    create function cron.schedule(text,text,text) returns bigint language sql as $$
      insert into cron.job(jobname,schedule,command) values ($1,$2,$3)
      on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command returning jobid;
    $$;
    create function cron.alter_job(job_id bigint,schedule text) returns void language sql as $$
      update cron.job set schedule=$2 where jobid=$1;
    $$;
    select cron.schedule('other','* * * * *','other()');
    create schema net;
    create table net.calls(id bigserial primary key,url text,headers jsonb,body jsonb,timeout_milliseconds integer);
    create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer)
    returns bigint language plpgsql as $$
    declare req bigint;
    begin
      if current_setting('mock.refuse',true)='yes' then raise exception 'unavailable'; end if;
      insert into net.calls(url,headers,body,timeout_milliseconds) values ($1,$2,$3,$4) returning id into req;
      return req;
    end;
    $$;
  `);
  await db.exec(sql);
  await db.exec(sql);
  await db.exec("update cron.job set active=false where jobname='lyvra_sorocaba_xlsx'");
  await db.exec(recovery);
  await db.exec(recovery);
  assert.equal(await scalar("select active from cron.job where jobname='lyvra_sorocaba_xlsx'"),false);
  await db.exec("update cron.job set active=true where jobname='lyvra_sorocaba_xlsx'");
  assert.deepEqual(await query("select jobname as name,schedule,command from cron.job order by jobid"),[
    {name:"other",schedule:"* * * * *",command:"other()"},
    {name:"lyvra_sorocaba_xlsx",schedule:"7,17,27,37,47,57 * * * *",command:"select private.dispatch_sorocaba_xlsx()"},
  ]);
  assert.equal((await status()).enabled,false);
  assert.equal(await dispatch(),null);
  assert.equal(await scalar("select count(*) from private.sorocaba_xlsx_state"),1);
  assert.equal(await scalar("select count(*) from pg_class where relname like 'sorocaba_xlsx_%' and relrowsecurity"),2);
  for (const name of ["anon","authenticated","service_role"]) {
    await role(name);
    const blocked = ["select * from private.sorocaba_xlsx_state","select * from private.sorocaba_xlsx_reports",
      "update private.sorocaba_xlsx_state set enabled=true","select private.dispatch_sorocaba_xlsx()",
      "select private.dispatch_sorocaba_xlsx(true)", "select private.end_sorocaba_xlsx('success')","select private.valid_sorocaba_xlsx('{}',current_date)"];
    if(name!=="service_role") blocked.push("select public.claim_sorocaba_xlsx('')","select public.finish_sorocaba_xlsx('','{}')");
    for (const q of blocked) await assert.rejects(db.query(q),{code:"42501"});
  }
  await rearm();
  assert.equal(await dispatch(),null);
  assert.equal(await scalar("select count(*) from net.calls"),0);
  await admin("update public.units set is_active=true where code='sorocaba'");
  // A leaked pg_net header must be useless to public clients even before redemption.
  const protectedToken = await send();
  for (const name of ["anon","authenticated"]) {
    await role(name);
    await assert.rejects(scalar("select public.claim_sorocaba_xlsx($1)",[protectedToken]),{code:"42501"});
  }
  const first = await claim(protectedToken);
  for (const name of ["anon","authenticated"]) {
    await role(name);
    await assert.rejects(scalar("select public.finish_sorocaba_xlsx($1,$2)",[first.ticket,'{"error":"challenge"}']),{code:"42501"});
  }
  const today = first.day;
  await admin();
  assert.equal(today,await scalar("select to_char(clock_timestamp() at time zone 'America/Sao_Paulo','YYYY-MM-DD')"));
  const row = { account:"Conta de teste", supplier:"Fornecedor fictício", category:"Insumos", due:today, cents:734,
    kind:"variable" };
  const valid = {items:[row,{...row,supplier:null,kind:"fixed"}],openCents:1468,paidCents:546,totalCents:2014,
    paidCount:1,missingSuppliers:1};
  for(const wrong of [null,"bad","0".repeat(64),first.ticket+" "]) {
    assert.equal(await claim(wrong),null);
    assert.equal(await finish(wrong,valid),false);
  }
  assert.equal(await claim(first.ticket),null);
  assert.equal(await finish(first.ticket,valid),true);
  assert.equal(await finish(first.ticket,valid),false);
  const success = await cleared("success");
  assert.equal(success.failures,0);
  assert.ok(success.last_success);
  assert.equal(await dispatch(),null);
  assert.ok(success.next_try>success.requested_at);
  const [snapshot] = await report();
  assert.deepEqual(snapshot.items,valid.items);
  assert.equal(snapshot.open_cents,1468);
  assert.equal(snapshot.total_cents,2014);
  assert.equal(snapshot.missing_suppliers,1);
  assert.equal(snapshot.period.toISOString().slice(0,10),today.slice(0,7)+"-01");

  const review = await readFile(new URL("../supabase/migrations/20270102212345_xlsx_zero_review.sql",import.meta.url),"utf8");
  await admin(review);
  await admin(review);
  const validate = position => scalar("select private.valid_sorocaba_xlsx($1,$2)",[JSON.stringify(position),today.slice(0,7)+"-01"]);
  const mixed = {...valid,items:[...valid.items,{...row,cents:0}]};
  assert.equal(await validate(mixed),true);
  assert.equal(await validate({...mixed,items:[{...row,cents:0}],openCents:0,totalCents:546,missingSuppliers:0}),false);
  assert.equal(await validate({...mixed,items:[...valid.items,{...row,cents:"0"}]}),false);
  // A valid capability only permits a single attempt, including rejected inputs.
  const badRows = [
    {account:""},{account:"a".repeat(121)},{account:null},{account:"x\nx"},{category:2},{supplier:" "},
    {due:"2027-02-30"},{due:"2000-02-28"},{due:"28/12/2026"},{kind:"other"},{cents:-1},
    {cents:0},{cents:734.1},{cents:"734"},{cents:100000000000},{unwanted:"unexpected"},
  ].map(changes=>({...valid,items:[{...row,...changes},valid.items[1]]}));
  const bad = [null,[],{},false,{error:"unknown"},{error:"timeout",extra:true},...badRows,
    {...valid,items:[{},null]},{...valid,items:[]},{...valid,items:[null]},{...valid,items:5},
    {...valid,extra:1},{...valid,missingSuppliers:0},{...valid,paidCount:999},
    {...valid,paidCount:0},{...valid,paidCount:2147483647},{...valid,openCents:"1468"},
    {...valid,openCents:1467,totalCents:2013},{...valid,paidCents:547},{...valid,totalCents:null}];
  for (const value of bad) {
    await rearm();
    const {ticket} = await start();
    assert.equal(await finish(ticket,value),false);
    assert.equal(await finish(ticket,valid),false);
    assert.deepEqual((await cleared("invalid_report")).last_success,success.last_success);
    assert.deepEqual(await report(),[snapshot]);
  }

  for(const error of ["credentials_missing","wrong_unit","login_required","authentication_failed","challenge"]) {
    await rearm();
    const {ticket} = await start();
    assert.equal(await finish(ticket,{error}),true);
    assert.equal((await cleared(error)).enabled,false);
    await due();
    assert.equal(await dispatch(),null);
  }
  await rearm();
  for(const [i,error] of ["wrong_total","unavailable","collection_failed"].entries()) {
    await due();
    const {ticket} = await start();
    assert.equal(await finish(ticket,{error}),true);
    const s = await cleared(error);
    assert.equal(s.failures,i+1);
    assert.equal(s.enabled,i<2);
  }
  await due();
  assert.equal(await dispatch(),null);
  assert.deepEqual(await report(),[snapshot]);

  for(const mutation of ["expires_at=clock_timestamp()-interval '1 second'","day=day-1","enabled=false"]) {
    await rearm();
    const token = await send();
    await admin("update private.sorocaba_xlsx_state set "+mutation);
    assert.equal(await claim(token),null);
    await cleared("timeout");
    await rearm();
    const {ticket} = await start();
    await admin("update private.sorocaba_xlsx_state set "+mutation);
    assert.equal(await finish(ticket,valid),false);
    await cleared("timeout");
  }
  // Reproduce a long outage with no claim. Only the clock moves between ticks.
  await rearm();
  const expire = (minutes=10) => admin(`update private.sorocaba_xlsx_state set
    requested_at=clock_timestamp()-interval '${minutes} minutes',
    expires_at=clock_timestamp()-interval '1 second'`);
  const advance = minutes => admin(`update private.sorocaba_xlsx_state set
    next_try=next_try-interval '${minutes} minutes'`);
  const oldTokens = [];
  let pending = await send();
  for (const [i,delay] of [10,20,40,60,60].entries()) {
    oldTokens.push(pending);
    await expire();
    if (delay>10) {
      assert.equal(await dispatch(),null);
      const s = await cleared("timeout");
      assert.equal(s.next_try.getTime(),Math.floor(s.requested_at.getTime()/60000)*60000+delay*60000);
      assert.equal(await dispatch(),null);
      await advance(delay-10);
    }
    pending = await send();
    const s = await status();
    assert.equal(s.startup_failures,Math.min(i+1,4));
    assert.equal(s.history[0].phase,"queued");
    assert.equal(s.history[0].retry_minutes,delay);
    assert.equal(s.enabled,true);
    assert.equal(s.failures,0);
    assert.deepEqual(s.last_success,success.last_success);
    assert.deepEqual(await report(),[snapshot]);
    assert.equal(await claim(oldTokens[i]),null);
  }
  const recovered = await claim(pending);
  assert.equal(await finish(recovered.ticket,valid),true);
  assert.equal(await finish(recovered.ticket,valid),false);
  const renewed = await cleared("success");
  assert.equal(renewed.startup_failures,0);
  assert.equal(renewed.failures,0);
  assert.equal(renewed.next_try-renewed.requested_at,55*60000);
  await advance(50);
  assert.equal(await dispatch(),null);
  await advance(10);
  const afterRecovery = await start();
  assert.equal(await finish(afterRecovery.ticket,valid),true);
  const saved = await report();

  // A retry is not an authorization. A revoked unit, a manual pause and
  // an access challenge still block further work, even during recovery.
  await due();
  const revoked = await send();
  await admin("update public.units set is_active=false where code='sorocaba'");
  assert.equal(await claim(revoked),null);
  assert.equal((await cleared("wrong_unit")).enabled,false);
  await admin("update public.units set is_active=true where code='sorocaba'");
  await advance(100);
  assert.equal(await dispatch(),null);
  await rearm();
  const halted = await send();
  await expire();
  await admin("update private.sorocaba_xlsx_state set enabled=false");
  assert.equal(await dispatch(),null);
  assert.equal((await status()).enabled,false);
  assert.equal(await claim(halted),null);

  // A failed enqueue must back off as well. A previously recorded error
  // after claim remains in the counter and blocks the third real failure.
  await rearm();
  for (let n=1; n<=3; n++) {
    await due();
    const {ticket:expired} = await start();
    await expire();
    assert.equal(await dispatch(),null);
    const s = await cleared("timeout");
    assert.equal(s.history[0].phase,"running");
    assert.equal(s.history[0].retry_minutes,undefined);
    assert.equal(s.failures,n);
    assert.equal(s.enabled,n<3);
    assert.equal(await finish(expired,valid),false);
    if(n===2) {
      await admin("set mock.refuse='yes'");
      await due();
      for (const minutes of [10,20,40,60]) {
        assert.equal(await dispatch(),null);
        const retry = await cleared("unavailable");
        assert.equal(retry.history[0].retry_minutes,minutes);
        assert.equal(retry.failures,2);
        assert.equal(retry.enabled,true);
        assert.equal(await dispatch(),null);
        assert.deepEqual((await status()).history,retry.history);
        await advance(minutes);
      }
      await admin("set mock.refuse='no'");
    }
  }
  await advance(100);
  assert.equal(await dispatch(),null);
  assert.deepEqual(await report(),saved);
  await rearm();
  await send();
  await expire();
  const blocked = await start();
  assert.equal(await finish(blocked.ticket,{error:"challenge"}),true);
  await advance(100);
  assert.equal(await dispatch(),null);
  assert.equal((await status()).enabled,false);

  await rearm();
  const {ticket} = await start();
  const updated = {...valid,items:[row,row],missingSuppliers:0};
  assert.equal(await finish(ticket,updated),true);
  assert.equal((await report()).length,1);
  assert.deepEqual((await report())[0].items,updated.items);
  assert.equal((await cleared("success")).history.length,10);
  await db.exec(sql);
  await db.exec(recovery);
  assert.equal((await status()).enabled,true);
  assert.deepEqual((await report())[0].items,updated.items);
  // The explicit transport probe cannot trigger a login or persist a capture.
  assert.equal(await dispatch(true),null);
  const previous = await report();
  await admin("update private.sorocaba_xlsx_state set enabled=false,failures=2");
  const beforeProbe = await status();
  const checkProbe = async latest => {
    const s = await cleared(latest);
    assert.equal(s.history[0].probe,true);
    assert.equal(s.enabled,false);
    assert.equal(s.failures,2);
    assert.deepEqual(s.next_try,beforeProbe.next_try);
    assert.deepEqual(s.last_success,beforeProbe.last_success);
    assert.deepEqual(await report(),previous);
    assert.equal(await dispatch(),null);
  };
  for (const code of ["credentials_missing","unavailable","ready"]) {
    const probe = await start(true);
    assert.equal(await dispatch(true),null);
    assert.equal(await finish(probe.ticket,{probe:code}),true);
    assert.equal(await finish(probe.ticket,{probe:code}),false);
    await checkProbe(code);
  }
  for (const invalid of [valid, null, {error:"credentials_missing"}, {probe:"other"}, {probe:"ready",...valid}]) {
    const probe = await start(true);
    assert.equal(await finish(probe.ticket,invalid),false);
    await checkProbe("unavailable");
  }
  await admin("set mock.refuse='yes'");
  assert.equal(await dispatch(true),null);
  await checkProbe("unavailable");
  await admin("set mock.refuse='no'");
  const stale = await send(true);
  await admin("update private.sorocaba_xlsx_state set expires_at=clock_timestamp()-interval '1 second'");
  assert.equal(await dispatch(),null);
  await checkProbe("timeout");
  assert.equal(await claim(stale),null);
  const old = await start(true);
  await admin("update private.sorocaba_xlsx_state set day=day-1");
  assert.equal(await finish(old.ticket,{probe:"ready"}),false);
  await checkProbe("timeout");
  const raced = await send(true);
  await admin("update private.sorocaba_xlsx_state set enabled=true");
  assert.equal(await claim(raced),null);
  await checkProbe("timeout");
  // A probe cannot consume the first real run's cooldown. An actual
  // capture must never accept a diagnostic response in lieu of a report.
  await due();
  const ready = await start(true);
  assert.equal(await finish(ready.ticket,{probe:"ready"}),true);
  await admin("update private.sorocaba_xlsx_state set enabled=true, failures=0");
  const real = await start();
  assert.equal(await finish(real.ticket,{probe:"ready"}),false);
  assert.equal((await cleared("invalid_report")).failures,1);
  await due();
  const good = await start();
  assert.equal(await finish(good.ticket,valid),true);
  assert.equal((await cleared("success")).history[0].probe,false);
  assert.deepEqual((await report())[0].items,valid.items);
  console.log("Sorocaba XLSX · cron, isolamento, autorização única, limites, falhas, expiração e posição validados.");
} finally {
  await db.close();
}
