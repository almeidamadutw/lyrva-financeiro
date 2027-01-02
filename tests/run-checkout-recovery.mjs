// Isolated PostgreSQL test. Synthetic payments only, no network or live credentials.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : "@electric-sql/pglite");
const db = new PGlite();
const query = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args) => Object.values((await query(sql, args))[0])[0];
const migrations = await Promise.all([
  "20270102210637_checkout_recovery_window",
  "20270102210739_checkout_recent_first",
  "20270102210952_checkout_bulk_reconciliation"
].map(name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8")));
const rpc = "public.apply_checkout_window(uuid,date,jsonb,integer)";
const month = "date_trunc('month', now() at time zone 'America/Sao_Paulo')::date";
const claim = () => scalar("select private.claim_checkout_window('salto_de_pirapora')");
const apply = (job, rows) => scalar("select public.apply_checkout_window($1,$2,$3,600)",
  [job.token, job.start, rows === null ? null : JSON.stringify(rows)]);

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema private;
    create table public.units(id bigint primary key, code text, is_active boolean);
    create table private.checkout_sources(unit_id bigint primary key, business text, enabled boolean,
      request_id uuid, requested_month date, lease_until timestamptz, retry_at timestamptz,
      refreshed_at timestamptz, last_error boolean);
    create table private.clinicorp_sync_control(singleton boolean, enabled boolean);
    create table private.clinicorp_sync_unit_limits(unit_id bigint, reminder_source_reserved_until timestamptz,
      next_source_at timestamptz, consecutive_failures integer);
    create table private.checkout_windows(unit_id bigint, period date, checked_at timestamptz,
      primary key(unit_id, period));
    create table private.checkout_priority(unit_id bigint, period date);
    create table private.clinicorp_production(estimate_id uuid);
    create table private.checkout_events(estimate_id uuid, field text);
    create table private.checkout_estimates(
      id uuid primary key default gen_random_uuid(), unit_id bigint, patient text, treatment text, plan text,
      patient_name text, approved_on date, notes text, amount_cents bigint, checkout_cents bigint default 0,
      stage text default 'review', active boolean default true, revision int default 0,
      unlinked_header text, report_on date, unique(unit_id,patient,treatment,plan));
    create table public.clinicorp_payment_snapshot(
      unit_id bigint, clinicorp_patient_id text, amount numeric, raw jsonb, source_presence text,
      cancelled boolean, source_presence_checked_at timestamptz, last_seen_at timestamptz);
    -- These helpers are unchanged by the migrations. Only the reconciliation and claim logic is under test.
    create function private.capture_checkout_headers(bigint,date,text) returns void language plpgsql as $$
      begin return; end $$;
    create function private.refresh_checkout_signals(bigint,date,timestamptz) returns integer language sql as $$select 0$$;
    create function public.apply_checkout_window(uuid,date,jsonb,integer) returns integer language plpgsql as $$
      begin return private.apply_checkout_window($1,$2,$3,$4); end $$;
    revoke execute on function ${rpc} from public;
    grant execute on function ${rpc} to service_role;
    insert into public.units values (1,'sorocaba',true),(2,'salto_de_pirapora',true);
    insert into private.clinicorp_sync_control values(true,true);
    insert into private.checkout_sources(unit_id,business,enabled,refreshed_at,last_error)
      values (1,'101',true,now(),false),(2,'202',true,now()-interval '10 days',true);
  `);
  await db.exec(`grant execute on function ${rpc} to anon`);
  await assert.rejects(db.exec(migrations[0]), /Unexpected checkout RPC permissions/);
  await db.exec(`revoke execute on function ${rpc} from anon`);
  for (let pass = 0; pass < 2; pass++) for (const sql of migrations) await db.exec(sql);
  assert.equal(await scalar(`select 'statement_timeout=50s'=any(proconfig) from pg_proc where oid='${rpc}'::regprocedure`), true);
  for (const role of ["anon","authenticated","service_role"]) {
    assert.equal(await scalar(`select has_function_privilege('${role}', '${rpc}', 'execute')`), role === "service_role");
  }
  const [dates] = await query(`select (${month})::text as current, (${month}-interval '1 month')::date::text as previous,
    (${month}-interval '2 months')::date::text as older`);
  // A lease, a provider backoff and an active reminder reservation each block new claims.
  await db.exec("insert into private.clinicorp_sync_unit_limits values(2,now()+interval '1 hour',null,0)");
  assert.equal(await claim(), null);
  await db.exec("truncate private.clinicorp_sync_unit_limits");
  const first = await claim();
  assert.equal(first.start, dates.current);
  assert.equal(await claim(), null);
  await assert.rejects(apply(first,[{business:"101"}]), {code:"22023"});
  assert.equal(await apply(first,null), -1);
  assert.equal(await claim(), null);
  assert.equal(await scalar("select count(*) from private.checkout_windows"), 0);
  await db.exec("update private.checkout_sources set retry_at=null where unit_id=2");

  const run = async size => {
    await db.exec(`
      truncate private.checkout_estimates, private.clinicorp_production, private.checkout_windows,
        public.clinicorp_payment_snapshot, private.checkout_events;
      update private.checkout_sources set request_id=null,lease_until=null,retry_at=null,
        refreshed_at=now()-interval '10 days',last_error=true where unit_id=2;
      insert into private.checkout_estimates(unit_id,patient,treatment,plan,amount_cents,checkout_cents,
        approved_on,unlinked_header,stage,active)
      select u,p,t,plan,10000,old_total,${month}-interval '2 months',header,stage,active from (values
        (2,'10','1','11',0,null,'open',true),
        (2,'10','2','12',0,null,'closed',true),
        (2,'20',null,null,0,'88','open',true),
        (2,'30','3','13',500,null,'open',true),
        (2,'40','4','14',600,null,'open',true),
        (2,'50','5','15',700,null,'review',false),
        (2,'60','6','16',800,null,'open',true),
        (1,'10','1','11',999,null,'open',true)
      ) v(u,p,t,plan,old_total,header,stage,active);
      insert into public.clinicorp_payment_snapshot
      select u,p,amount,jsonb_build_object('TreatmentId',t,'ReceiverBusinessId',business,
        'PaymentHeaderId',header,'CancelInstallment',flag,'CheckOutDate',day),
        presence,cancelled,case when changed then now() else now()-interval '30 days' end,null
      from (values
        (2,'10',10.005,'1','202','11',null,'2025-01-01','present',false,false),
        (2,'10',20.005,'1','202','12',null,'2025-01-01','present',false,false),
        (2,'10',3,'2','202','13',null,'2025-01-01','present',false,true),
        (1,'10',90,'1','202','11',null,'2025-01-01','present',false,true),
        (2,'10',90,'1','101','11',null,'2025-01-01','present',false,true),
        (2,'10',90,'1','202','11','X','2025-01-01','present',false,true),
        (2,'10',90,'1','202','0',null,'2025-01-01','present',false,true),
        (2,'10',90,'1','202','11',null,null,'present',false,true),
        (2,'10',-90,'1','202','11',null,'2025-01-01','present',false,true),
        (2,'20',7,null,'202','88',null,'2025-01-01','present',false,true),
        (2,'20',8,null,'202','89',null,'2025-01-01','present',false,true),
        (2,'30',5,'3','202','31',null,'2025-01-01','present',true,true),
        (2,'40',6,'4','202','41',null,'2025-01-01','missing',false,true),
        (2,'50',7,'5','202','51',null,'2025-01-01','present',false,true),
        (2,'60',9,'6','202','61',null,'2025-01-01','present',false,false),
        (2,'70',10,'7','202','71',null,'2025-01-01','present',false,false)
      ) v(u,p,amount,t,business,header,flag,day,presence,cancelled,changed);
      insert into public.clinicorp_payment_snapshot
      select 2,'99',0,'{}'::jsonb,'missing',true,null,now()
      from generate_series(1, ${size} - (select count(*)::int from public.clinicorp_payment_snapshot
        where unit_id=2 and source_presence_checked_at>=now()-interval '10 days'));
    `);
    assert.equal(await scalar(`select count(*) from public.clinicorp_payment_snapshot a
      join private.checkout_sources s on s.unit_id=a.unit_id where a.unit_id=2
        and greatest(a.source_presence_checked_at,a.last_seen_at)>=s.refreshed_at-interval '2 minutes'`), size);
    const job = await claim();
    assert.equal(job.start, dates.current);
    const rows = [{business:"202",patient:"70",treatment:"7",plan:"17",approved:job.start,name:"Fixture",cents:3000}];
    assert.equal(await apply(job, rows), 1);
    await assert.rejects(apply(job, rows), {code:"22023"});
    assert.equal(await scalar("select last_error from private.checkout_sources where unit_id=2"), false);
    assert.equal(await scalar("select count(*) from private.checkout_windows where unit_id=2"), 1);
    const result = await query(`select unit_id,patient,treatment,checkout_cents,stage,revision
      from private.checkout_estimates order by unit_id,patient,treatment`);
    assert.deepEqual(result.map(row => Object.values(row)), [
      [1,"10","1",999,"open",0], [2,"10","1",3002,"open",1], [2,"10","2",300,"closed",1],
      [2,"20",null,700,"open",1], [2,"30","3",0,"open",1], [2,"40","4",0,"open",1],
      [2,"50","5",700,"review",0], [2,"60","6",800,"open",0], [2,"70","7",1000,"review",1]
    ]);
    await db.exec(`insert into private.clinicorp_production select id from private.checkout_estimates;
      insert into private.checkout_windows values(2,${month}-interval '1 month',now()-interval '4 hours')`);
    const previous = await claim();
    assert.equal(previous.start, dates.previous);
    assert.equal(await apply(previous, []), 0);
    assert.equal((await claim()).start, dates.older);
    return result;
  };
  const incremental = await run(4999);
  assert.deepEqual(await run(5000), incremental);
  assert.deepEqual(await run(39818), incremental);
  console.log("Checkout validado com 4.999, 5.000 e 39.818 alterações fictícias, permissões e ordem de atualização.");
} finally {
  await db.close();
}
