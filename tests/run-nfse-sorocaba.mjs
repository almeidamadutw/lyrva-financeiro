// Isolated PostgreSQL with real pgcrypto, synthetic identities, and inert Vault,
// pg_net and pg_cron substitutes. No external calls, real secrets or accounts.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const base = process.env.LYVRA_PGLITE_MODULE ? pathToFileURL(process.env.LYVRA_PGLITE_MODULE) : null;
const { PGlite } = await import(base?.href ?? "@electric-sql/pglite");
const { pgcrypto } = await import(base ? new URL("./contrib/pgcrypto.js",base).href : "@electric-sql/pglite/contrib/pgcrypto");
const migrations = new URL("../supabase/migrations/", import.meta.url);
const load = name => readFile(new URL(name, migrations), "utf8");
const file = process.env.LYVRA_NFSE_SQL ?? (await readdir(migrations)).find(n => n.endsWith("_nfse_sorocaba_beta.sql"));
assert.ok(file, "Missing nfse_sorocaba_beta migration");
const sql = await load(file);
const db = new PGlite({ extensions: { pgcrypto } });
const scalar = async (q, args = []) => Object.values((await db.query(q, args)).rows[0])[0];
const admin = (command = "") => db.exec("reset role; " + command);
const service = (command = "") => admin(command + "; set role service_role;");
const auth = { subject:"10000000-0000-4000-8000-000000000001", session:"20000000-0000-4000-8000-000000000002", token:"a".repeat(64) };
const issuer = "00000000000191", other = "00000000000272", doc = "01234567890";
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
const month = today.slice(0,7);
const key = (n, id = issuer) => "355220512" + id + String(n).padStart(13,"0") + month.replace("-","").slice(2) + "1234567890";
const note = (n, recipient = doc) => ({
  key:key(n), number:String(n), issuedOn:today, competence:today, cents:10000*n, recipient,
});
const rpc = (action, input) => scalar("select public.nfse_sorocaba_beta($1,$2::jsonb)", [action, JSON.stringify(input)]);
const read = (extras = {}) => rpc("read", { ...auth, ...extras });
const denied = { code:"42501" };
const sealed = "A".repeat(400);
const expiresAt = new Date(Date.now()+86400000).toISOString();
const dispatch = async () => {
  await admin();
  return scalar("select private.dispatch_nfse_sorocaba()");
};
const runJob = async (checkReplay = true) => {
  await admin("update private.nfse_sorocaba set next_try=now()");
  assert.ok(await dispatch());
  assert.equal(await dispatch(), null);
  const call = await scalar("select to_jsonb(n) from net.calls n order by id desc limit 1");
  assert.equal(call.url, "https://lyvrafinanceiro.com.br/api/nfse/sorocaba");
  assert.deepEqual(call.body, {});
  assert.doesNotMatch(JSON.stringify(call), new RegExp(sealed+"|"+issuer));
  assert.match(call.headers.Authorization, /^Bearer [0-9a-f]{64}$/);
  const input = { token:call.headers.Authorization.slice(7) };
  await service();
  if (checkReplay) await assert.rejects(rpc("claim", { token:"c".repeat(64) }), denied);
  const claim = await rpc("claim", input);
  assert.equal(claim.sealed, sealed);
  assert.equal(claim.cnpj, issuer);
  if (checkReplay) await assert.rejects(rpc("claim", input), denied);
  return claim;
};

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema extensions; create extension pgcrypto with schema extensions;
    create schema private; grant usage on schema private to anon,authenticated,service_role;
    create schema auth;
    create table auth.sessions(id uuid primary key, user_id uuid, not_after timestamptz);
    create table public.profiles(user_id uuid primary key, is_active boolean, role text, operational_area text);
    create table public.units(id bigint primary key, code text unique, is_active boolean);
    create table public.profile_units(user_id uuid, unit_id bigint);
    insert into auth.sessions values ('${auth.session}','${auth.subject}',null);
    insert into public.profiles values ('${auth.subject}',true,'suporte','support');
    insert into public.units values (1,'sorocaba',true),(2,'salto_de_pirapora',true);
    insert into public.profile_units values ('${auth.subject}',1),('${auth.subject}',2);
    create schema cron;
    create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
    create schema net;
    create table net.calls(id bigserial primary key, url text, headers jsonb, body jsonb);
    create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer)
      returns bigint language sql as $$ insert into net.calls(url,headers,body) values($1,$2,$3) returning id $$;
    create schema vault;
    create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text,name text unique);
    create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(new_secret text,new_name text default null,new_description text default '')
      returns uuid language sql as $$ insert into vault.secrets(secret,name) values($1,$2) returning id $$;
    create function vault.update_secret(secret_id uuid,new_secret text)
      returns void language sql as $$ update vault.secrets set secret=$2 where id=$1 $$;
    create table private.clinicorp_inbox(unit_id bigint,entity_type text,payload jsonb);
    create table public.clinicorp_payment_snapshot(unit_id bigint,clinicorp_payment_id text,
      amount numeric,source_presence text,payment_confirmed boolean,cancelled boolean,payment_form text,raw jsonb);
    insert into public.clinicorp_payment_snapshot
      select u,id,amount,'present',confirmed,cancelled,form,
        jsonb_build_object('ConfirmedDate','${today}T16:00:00-03:00','PayerDocumentNumber','012.345.678-90')
      from (values (1,'a',100,true,false,'Boleto'),(2,'a',100,true,false,'Boleto'),
        (1,'b',200,true,false,'Boleto'),(1,'c',200,true,false,'Boleto bancário'),
        (1,'d',400,true,false,'Pix'),(1,'e',400,true,true,'Boleto'),
        (1,'f',400,false,false,'Boleto'),(2,'g',400,true,false,'Boleto')) f(u,id,amount,confirmed,cancelled,form);
    insert into public.clinicorp_payment_snapshot values (1,'h',500,'present',true,false,'Boleto',
      jsonb_build_object('PayerCPF','${other}','ReceivedDate','${today}'));
    set timezone='Pacific/Kiritimati';
  `);
  const hub = await load("20261208133500_lyvra_hub_session.sql");
  await db.exec(hub.split("create or replace function public.lyvra_hub_validate_identity(")[0]);
  const fiscal = await load("20261204140254_unified_paid_boleto_fiscal_queue.sql");
  await db.exec(fiscal.split("create index if not exists clinicorp_snapshot_paid_boleto_day_idx")[0]);
  await db.exec(`
    insert into private.lyvra_hub_sessions values (
      '${auth.session}','${auth.token}',repeat('x',50),gen_random_uuid(),'${auth.subject}',
      'suporte','support',array['salto_de_pirapora','sorocaba'],now()+interval '1 hour',
      now()+interval '75 seconds',null
    );
    insert into private.clinicorp_inbox
    select unit,'invoice',jsonb_build_object('url','https://teste.invalid/'||access_key,'Type','NFSe','Status',status)
    from (values (1,'${key(1)}','autorized'),(1,'${key(2)}','authorized'),(1,'${key(3)}','autorizada'),
      (2,'${key(4,other)}','authorized'), (1,'${key(5,other)}','cancelled')) f(unit,access_key,status);
  `);
  const ledger = () => scalar("select jsonb_agg(s order by s.unit_id,s.clinicorp_payment_id) from public.clinicorp_payment_snapshot s");
  const before = await ledger();
  // Never choose an issuer from an ambiguous inbox, or from fewer than three distinct keys.
  for (const change of [
    "update private.clinicorp_inbox set payload=payload||jsonb_build_object('Status','authorized')",
    "delete from private.clinicorp_inbox where payload->>'Status'='autorizada'",
  ]) {
    await admin("begin; "+change);
    await db.exec(sql);
    assert.equal(await scalar("select count(*)::int from private.nfse_sorocaba"),0);
    await db.exec("rollback");
  }
  await db.exec(sql);
  await db.exec(sql);
  assert.equal(await scalar("select issuer from private.nfse_sorocaba"),issuer);
  assert.equal(await dispatch(), null);
  for (const role of ["anon","authenticated","service_role"]) {
    await admin("set role "+role);
    for (const name of ["","_notes","_events","_audit"]) {
      await assert.rejects(db.query("select * from private.nfse_sorocaba"+name),denied);
      await assert.rejects(db.query("delete from private.nfse_sorocaba"+name+" where false"),denied);
    }
    await assert.rejects(db.query("select private.dispatch_nfse_sorocaba()"),denied);
    await assert.rejects(db.query("select private.nfse_sorocaba_report(current_date,0)"),denied);
    if (role !== "service_role") await assert.rejects(read(),denied);
  }
  for (const change of [{ session:auth.subject },{ subject:auth.session },{ token:"b".repeat(64) }])
    await assert.rejects(read(change),denied);
  for (const change of [
    "update private.lyvra_hub_sessions set revoked_at=now()",
    "update private.lyvra_hub_sessions set lease_until=now()",
    "update auth.sessions set not_after=now()",
    "update public.profiles set is_active=false",
    "update public.units set is_active=false where code='sorocaba'",
    "delete from public.profile_units where unit_id=2",
  ]) {
    await service("begin; "+change);
    await assert.rejects(read(),denied);
    await db.exec("rollback");
  }
  await service();
  const blank = await read();
  assert.equal(blank.month,month);
  assert.equal(blank.connected,false);
  assert.equal(blank.total,0);
  assert.equal(blank.unit,"sorocaba");
  assert.equal(blank.issuerSuffix,issuer.slice(-4));
  const invalid = { code:"22023" };
  await assert.rejects(read({month:"2025-13"}),invalid);
  await assert.rejects(read({offset:49}),invalid);
  await service("begin");
  const trial = await rpc("reserve",auth);
  assert.deepEqual(await rpc("reserve",auth),{error:"busy"});
  await rpc("finish",{ ...auth,ticket:trial.ticket,error:"rate_limit" });
  assert.deepEqual(await rpc("reserve",auth),{error:"rate_limit"});
  await rpc("disconnect",auth);
  assert.deepEqual(await rpc("reserve",auth),{error:"rate_limit"});
  await db.exec("rollback");
  await service();
  const {ticket,cnpj,nsu} = await rpc("reserve",auth);
  assert.equal(cnpj,issuer);
  assert.equal(nsu,0);
  const invoices = [note(1),note(2),note(3,null),note(4),note(5,other)];
  const first = { ...auth, ticket, sealed, expiresAt, batch:{ scanned:5, lastNsu:5, invoices, events:[] } };
  await assert.rejects(rpc("finish",{ ...first, expiresAt:"2000-01-01T00:00:00Z" }),invalid);
  await service("begin; update private.lyvra_hub_sessions set lease_until=now()");
  await assert.rejects(rpc("finish",first),denied);
  await db.exec("rollback");
  await service();
  assert.deepEqual((await read()).items,[]);
  await rpc("finish",first);
  await assert.rejects(rpc("finish",first),denied);
  const report = await read({ month, offset:0 });
  assert.equal(report.connected,true);
  assert.equal(report.total,5);
  assert.equal(report.activeCents,150000);
  assert.equal(report.matchedCount,2);
  assert.deepEqual(report.items.map(i=>i.match),["candidate","ambiguous","none","unmatched","candidate"]);
  assert.deepEqual(report.items.map(i=>i.paidOn),[today,null,null,null,today]);
  for (const secret of [issuer,doc,sealed,ticket,auth.subject,key(1)]) assert.ok(!JSON.stringify(report).includes(secret));
  assert.equal((await read({month,offset:50})).items.length,0);
  assert.deepEqual(await rpc("reserve",auth),{error:"busy"});
  assert.equal(await dispatch(),null,"No call during the backoff period");
  const job = await runJob();
  assert.equal(job.nsu,5);
  const save = batch => rpc("finish",{ticket:job.ticket,batch});
  // A bad page fails atomically after a valid first row, without losing the ticket.
  for (const incorrect of [
    { ...note(2), cents:999 },
    { ...note(7), key:key(7,other) },
    { ...note(7), key:"1234567"+key(7).slice(7) },
  ]) await assert.rejects(save({ scanned:2, lastNsu:7, invoices:[note(6),incorrect], events:[] }),invalid);
  await assert.rejects(save({ scanned:0, lastNsu:8, invoices:[], events:[] }),invalid);
  assert.equal((await read()).total,5);
  await save({ scanned:4, lastNsu:9, invoices:[note(3,null),{ ...note(6), cents:40000 }], events:[
    { key:key(1), status:"cancelled" }, { key:key(5), status:"replaced" },
  ] });
  const second = await read();
  assert.equal(second.total,6);
  assert.equal(second.activeCount,4);
  assert.equal(second.activeCents,130000);
  assert.equal(second.matchedCount,0);
  assert.equal(second.items[0].status,"cancelled");
  assert.equal(second.items[4].status,"replaced");
  assert.ok(second.items.filter(i=>i.status!=="active").every(i=>i.match==="none" && i.paidOn===null));

  // One confirmed boleto cannot become a unique candidate for two different invoices.
  await service(`insert into public.clinicorp_payment_snapshot values
    (1,'i',400,'present',true,false,'Boleto',jsonb_build_object('ConfirmedDate','${today}','PayerCPF','${doc}'))`);
  assert.deepEqual((await read()).items.filter(i=>i.cents===40000).map(i=>i.match),["ambiguous","ambiguous"]);
  await admin("delete from public.clinicorp_payment_snapshot where clinicorp_payment_id='i'");
  await admin("begin");
  const full = await runJob(false);
  await rpc("finish",{ ticket:full.ticket, batch:{
    scanned:50,lastNsu:59,invoices:Array.from({length:50},(_,i)=>note(i+7)),events:[],
  } });
  const pageA = await read(), pageB = await read({offset:50});
  assert.equal(pageA.latest,"more");
  assert.equal(pageA.items.length,50);
  assert.equal(pageB.items.length,6);
  assert.equal(new Set([...pageA.items,...pageB.items].map(i=>i.number)).size,56);
  const empty = await runJob(false);
  assert.equal(empty.nsu,59);
  await rpc("finish",{ ticket:empty.ticket,batch:{ scanned:0,lastNsu:59,invoices:[],events:[] } });
  const caughtUp = await read();
  assert.equal(caughtUp.latest,"success");
  assert.ok(Date.parse(caughtUp.nextTry)-Date.parse(caughtUp.lastSuccess)>=60*60*1000);
  assert.deepEqual(caughtUp.items,pageA.items);
  await db.exec("rollback");
  const failed = await runJob();
  assert.equal(failed.nsu,9);
  await rpc("finish",{ticket:failed.ticket,error:"unavailable"});
  const preserved = await read();
  assert.equal(preserved.latest,"unavailable");
  assert.deepEqual(preserved.items,second.items);
  assert.equal(preserved.lastSuccess,second.lastSuccess);

  const expired = await runJob();
  assert.equal(expired.nsu,9);
  await service("update private.nfse_sorocaba set lease_until=now()-interval '1 minute'");
  await assert.rejects(rpc("finish",{ ticket:expired.ticket, error:"certificate" }),denied);
  assert.equal(await dispatch(),null);
  await admin();
  assert.ok(await scalar("select next_try>=now()+interval '60 minutes' from private.nfse_sorocaba"));
  await admin("update private.nfse_sorocaba set expires_at=now()-interval '1 minute',next_try=now()");
  assert.equal(await dispatch(),null);
  await service();
  assert.equal((await read()).latest,"certificate");
  await admin("update private.nfse_sorocaba set expires_at=now()+interval '1 day'");
  const interrupted = await runJob();
  await rpc("disconnect",auth);
  await assert.rejects(rpc("finish",{ ticket:interrupted.ticket,error:"unavailable" }),denied);
  const disconnected = await read();
  assert.equal(disconnected.connected,false);
  assert.equal(disconnected.latest,"disconnected");
  assert.equal(disconnected.nextTry,null);
  assert.deepEqual(disconnected.items,second.items);
  assert.equal(await dispatch(),null);
  assert.equal(await scalar("select count(*)::int from vault.secrets"),0);
  assert.equal(await scalar("select nsu::int from private.nfse_sorocaba"),9);
  assert.deepEqual(await scalar("select jsonb_agg(action order by happened_at) from private.nfse_sorocaba_audit where actor=$1",[auth.subject]),
    ["connect","disconnect"]);
  assert.deepEqual(await ledger(),before);
  console.log("NFS-e Sorocaba SQL OK: sessão, isolamento, vínculos, eventos, tentativas, cursor e desconexão.");
} finally {
  await db.close();
}
