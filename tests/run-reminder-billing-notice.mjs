import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : "@electric-sql/pglite");
const db = new PGlite();
const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const migration = await read("supabase/migrations/20270102210526_reminder_billing_notice.sql");
const query = async sql => (await db.query(sql)).rows;
const view = "public.get_payment_reminder_dispatch_overview_v2";
const today = "(now() at time zone 'America/Sao_Paulo')::date";

try {
  await db.exec(`
    create role authenticated;
    create role anon;
    create role service_role;
    create schema private;
    grant usage on schema private to authenticated;
    create table public.units(id bigint primary key, code text, is_active boolean);
    create table public.financial_tasks(id bigint primary key, unit_id bigint, installment_id bigint, kind text);
    create table private.payment_reminder_dispatches(
      request_id int primary key, unit_id bigint, installment_id bigint, due_date date,
      fallback_for int, error_code text
    );
    create function private.current_user_active() returns boolean language sql stable
      as $$select current_setting('fixture.active')::boolean$$;
    create function private.has_unit_access(unit bigint) returns boolean language sql stable
      as $$select unit = any(string_to_array(current_setting('fixture.units'), ',')::bigint[])$$;
    -- Stub do contrato anterior. A tarefa 8 está fora da resposta autorizada do painel.
    create function public.get_payment_reminder_dispatch_overview(p_day date, p_unit_code text default null)
      returns table(task_id bigint, status text) language sql stable as $$
      select * from (values (1::bigint,'failed'), (2,'failed'), (3,'failed'), (4,'read'), (5,'rejected'),
        (6,'failed'), (7,'clinicorp_payer_identity_review'), (9,'failed'), (10,'failed'), (11,'failed')) as t
    $$;
    revoke all on function public.get_payment_reminder_dispatch_overview(date,text) from public;
    grant execute on function public.get_payment_reminder_dispatch_overview(date,text) to authenticated;
    insert into public.units values (1,'sorocaba',true),(2,'salto_de_pirapora',true),(3,'inativa',false);
    insert into public.financial_tasks
      select id, case id when 6 then 2 when 10 then 3 else 1 end, id,
        case when id = 11 then 'outra' else 'payment_reminder' end
      from generate_series(1,11) id;
    insert into private.payment_reminder_dispatches values
      (1,1,1,${today},null,'131042'), (2,1,2,${today},null,'131026'),
      (3,1,3,${today},null,'131026'), (13,1,3,${today},3,'131042'),
      (4,1,4,${today},null,'131042'), (5,1,5,${today},null,'131042'),
      (6,2,6,${today},null,'131042'), (7,1,7,${today},null,'131042'),
      (8,1,8,${today},null,'131042'), (9,1,9,${today},null,'131042'),
      (19,1,9,${today},9,null), (10,3,10,${today},null,'131042'),
      (11,1,11,${today},null,'131042'), (22,2,2,${today},null,'131042');
    set fixture.active = 'true';
    set fixture.units = '1';
  `);
  await db.exec(migration);
  await db.exec(migration);
  for (const name of [view, "private.get_payment_reminder_dispatch_overview_v2", "public.get_payment_reminder_dispatch_overview"]) {
    const [permissions] = await query(`select has_function_privilege('anon','${name}(date,text)','execute') as anon,
      has_function_privilege('service_role','${name}(date,text)','execute') as service,
      has_function_privilege('authenticated','${name}(date,text)','execute') as auth`);
    assert.deepEqual(permissions, {anon:false, service:false, auth:true});
  }
  assert.deepEqual(await query(`select prosecdef from pg_proc where oid='${view}(date,text)'::regprocedure`), [{prosecdef:false}]);
  await db.exec("set role authenticated;");
  await assert.rejects(query("select * from private.payment_reminder_dispatches"), /permission denied/);
  const results = await query(`select * from ${view}(${today}) order by task_id`);
  assert.deepEqual(results.map(row => Object.values(row)), [
    [1,"failed",true], [2,"failed",false], [3,"failed",true], [4,"read",false],
    [5,"rejected",true], [7,"clinicorp_payer_identity_review",false], [9,"failed",false]
  ]);
  assert.deepEqual(Object.keys(results[0]), ["task_id","status","meta_billing_issue"]);
  assert.deepEqual(await query(`select * from ${view}(${today},'salto_de_pirapora')`), []);
  for (const offset of [-32,32]) {
    assert.deepEqual(await query(`select * from ${view}(${today} + (${offset}))`), []);
  }
  assert.deepEqual(await query(`select * from ${view}(${today}-1) where meta_billing_issue`), []);
  await db.exec("set fixture.units = '1,2,3'");
  assert.deepEqual(await query(`select * from ${view}(${today},'salto_de_pirapora')`),
    [{task_id:6,status:"failed",meta_billing_issue:true}]);
  assert.deepEqual(await query(`select * from ${view}(${today},'inativa')`), []);
  await db.exec("set fixture.active = 'false'");
  assert.deepEqual(await query(`select * from ${view}(${today})`), []);
  await db.exec("reset role");
  assert.deepEqual(await query("select count(*) as total from private.payment_reminder_dispatches"), [{total:14}]);
  const screen = await read("components/payment-reminder-review.tsx");
  assert.match(screen, /meta_billing_issue === true && \(status === "failed" \|\| status === "rejected"\)/);
  assert.match(screen, /row\.dispatchStatus === null/);
  assert.match(screen, /PGRST202[\s\S]*?get_payment_reminder_dispatch_overview"/);
  assert.match(screen, /Meta 131042/);
  assert.doesNotMatch(screen, /get_payment_reminder_dispatch_status|whatsapp_webhook_events|external_message_id/);
  console.log("Aviso Meta 131042 validado com dados fictícios. Consulta anterior preservada.");
} finally {
  await db.close();
}
