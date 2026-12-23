// Isolated PostgreSQL with synthetic identities only. The fixture uses a timezone outside Brazil.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const mod = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(mod ? pathToFileURL(resolve(mod)).href : "@electric-sql/pglite");
const db = new PGlite();
const migrations = new URL("../supabase/migrations/", import.meta.url);
const read = file => readFile(new URL(file, migrations), "utf8");
const actor = id => "00000000-0000-0000-0000-00000000000" + id;
const login = id => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${actor(id)}';`);
const denied = { code: "42501" };
const goals = async code => (await db.query(code === undefined
  ? "select public.collection_goals() as result"
  : "select public.collection_goals($1) as result",code === undefined ? [] : [code])).rows[0].result;
const review = async (id,record) => (await db.query(record === undefined
  ? "select public.collection_review($1) as result"
  : "select public.collection_review($1,$2) as result",record === undefined ? [id] : [id,record])).rows[0].result;
const sor = "sorocaba", sal = "salto_de_pirapora";
const empty = code => ({code,eligible:0,awaiting:0,followed:0,multiple:0,reviewedWeek:0,
  over90:0,reviewed90:0,attempts:0,missingChannel:0});

// Compare the patient denominators against all pages of both live portfolio queries.
async function comparePages(code) {
  const patients = new Map();
  for (const portfolio of ["one","multiple"]) {
    let after = 0;
    while (true) {
      const {rows} = await db.query(`select id,patient_id,is_eligible,overdue_count
        from public.get_collection_portfolio_page($1,$2,$3,300)`,[code,portfolio,after]);
      for (const row of rows) {
        const current = patients.get(row.patient_id);
        patients.set(row.patient_id,{eligible:row.is_eligible || !!current?.eligible, multiple:row.overdue_count >= 2});
      }
      if (rows.length < 300) break;
      after = rows.at(-1).id;
    }
  }
  const [unit] = (await goals(code)).units;
  const eligible = [...patients.values()].filter(row => row.eligible);
  assert.equal(unit.eligible,eligible.length);
  assert.equal(unit.awaiting,patients.size-eligible.length);
  assert.equal(unit.multiple,eligible.filter(row => row.multiple).length);
}

try {
  await db.exec(await readFile(new URL("./fixtures/payment-reminder-due-day-schema.sql",import.meta.url),"utf8"));
  const source = await read("20261019170000_use_clinicorp_installment_payment_form.sql");
  await db.exec(source.slice(source.indexOf("CREATE OR REPLACE FUNCTION"),source.indexOf("REVOKE ALL")));
  await db.exec(`
    grant usage on schema private to authenticated;
    alter table profiles add role text default 'membro', add operational_area text default 'financeiro',
      add full_name text default 'Pessoa de teste';
    insert into profiles(user_id,role,operational_area) values
      ('${actor(4)}','gestora','management'), ('${actor(5)}','ceo','management'),
      ('${actor(6)}','suporte','financeiro'), ('${actor(7)}','membro','support'),
      ('${actor(8)}','membro','financeiro'), ('${actor(9)}','externo','financeiro');
    insert into profile_units values
      ('${actor(1)}',4), ('${actor(4)}',1), ('${actor(5)}',1), ('${actor(5)}',2), ('${actor(5)}',3),
      ('${actor(6)}',1), ('${actor(7)}',1), ('${actor(9)}',1);
    alter table collection_cases add patient_unit_id bigint, add eligible_at date, add responsible_user_id uuid,
      add protested_at timestamptz, add notes text, add updated_at timestamptz default now(),
      add unique(id,unit_id), add unique(installment_id);
    create table collection_interactions(id bigint generated always as identity primary key, unit_id bigint,
      collection_case_id bigint, performed_by uuid, channel text, outcome text, occurred_at timestamptz,
      notes text default 'Observação fictícia', foreign key (collection_case_id,unit_id) references collection_cases(id,unit_id));
    create index on collection_interactions(collection_case_id,occurred_at desc);
    create function public.local_today() returns date language sql stable as $$
      select (now() at time zone 'America/Sao_Paulo')::date
    $$;
    create function public.sp_midnight(date) returns timestamptz language sql immutable as $$
      select $1::timestamp at time zone 'America/Sao_Paulo'
    $$;
  `);
  const verification = await read("20261015140038_guard_unverified_clinicorp_collection_values.sql");
  await db.exec(verification.slice(0,verification.indexOf("create or replace function public.request")));
  const checkout = await read("20261223130754_checkout_review.sql");
  await db.exec(checkout.slice(checkout.indexOf("create or replace function private.checkout_units()"),
    checkout.indexOf("create or replace function private.get_checkout_review")));
  await db.exec(await read("20261223124703_collection_portfolio_page.sql"));
  await db.exec(await read("20261223125016_collection_notices.sql"));
  const file = (await readdir(migrations)).find(name => name.endsWith("_collection_goals.sql"));
  assert.ok(file);
  const migration = await read(file);
  await db.exec(migration);
  await db.exec(migration);
  await assert.rejects(goals(),denied);
  for (const role of ["anon","service_role"]) {
    await db.exec("reset role; set role " + role);
    await assert.rejects(goals(),denied);
    await assert.rejects(db.query("select private.collection_goals(null)"),denied);
    await assert.rejects(review(1,true),denied);
    await assert.rejects(db.query("select * from private.collection_reviews"),denied);
  }
  for (const user of [3,6,7,8,9]) {
    await login(user);
    await assert.rejects(goals(),denied);
  }
  await login(1);
  await assert.rejects(goals(sal),denied);
  await assert.rejects(goals("inactive_test"),denied);
  await assert.rejects(db.query("select private.collection_goals('salto_de_pirapora')"),denied);
  await assert.rejects(db.query("select * from private.collection_notice_events"),denied);
  await login(5);
  await assert.rejects(goals("other_test"),denied);
  assert.deepEqual(await goals(),{units:[empty(sor),empty(sal)]});

  await db.exec(`reset role;
    select private.test_create_reminder_installment(n, local_today() -
      case n when 1 then 91 when 3 then 90 when 4 then 130 when 5 then 99 when 6 then 1 when 9 then 1
        when 10 then 45 else 15 end,
      case n when 2 then 2 when 29 then 4 when 30 then 3 else 1 end)
      from generate_series(1,30) n;
    update profiles set full_name='Operação A' where user_id='${actor(1)}';
    update patient_units set patient_id=1 where id=2;
    insert into installments(id,unit_id,payment_plan_id,installment_number,clinicorp_installment_id,due_date)
      select n+100,1,n,2,'other-'||n,local_today()-case when n in (1,9) then 1 else 10 end
      from unnest(array[1,3,4,5,8,9]) n;
    insert into clinicorp_payment_snapshot(unit_id,clinicorp_payment_id,clinicorp_patient_id,due_date,amount)
      select unit_id,clinicorp_installment_id,'patient-'||payment_plan_id,due_date,expected_amount from installments where id>100;
    insert into collection_cases(id,unit_id,installment_id,status,patient_unit_id,eligible_at)
      select id,unit_id,id,'pending_contact',payment_plan_id,due_date+4 from installments;
    update collection_cases set eligible_at=local_today() where id=7;
    update collection_cases set status='closed' where id=11;
    update collection_cases set status='paid' where id=12;
    update installments set status='paid' where id=13;
    update installments set status='refunded' where id=14;
    update installments set status='cancelled' where id=15;
    update installments set due_date=local_today() where id=16;
    update installments set paid_amount=expected_amount where id=17;
    update installments set source='manual' where id=18;
    update installments set clinicorp_source_state='missing' where id=19;
    update payment_plans set archived_at=now() where id=20;
    update payment_plans set source='manual' where id=21;
    update payment_plans set status='cancelled' where id=22;
    update payment_plans set patient_unit_id=1 where id=23;
    update patient_units set settled_at=now() where id=24;
    update patient_units set is_active=false where id=25;
    update patient_units set clinicorp_patient_id=null where id=26;
    update payment_plans set payment_method='pix' where id in (27,28);
    update clinicorp_payment_snapshot set payment_form='pix' where clinicorp_payment_id='installment-27';
    -- Only 28 has a source-verified boleto despite the other method at plan level.
    update clinicorp_payment_snapshot set amount=0 where clinicorp_payment_id='installment-7';

    with local_time as (
      select sp_midnight(local_today()) as today,
        sp_midnight(date_trunc('week',local_today()::timestamp)::date) as monday,
        sp_midnight(date_trunc('month',local_today()::timestamp)::date) as first_day
    )
    insert into collection_interactions(unit_id,collection_case_id,performed_by,channel,outcome,occurred_at)
    select cc.unit_id,cc.id,case when a.authored then '${actor(1)}'::uuid end,a.channel,a.outcome,a.moment
    from local_time cross join lateral (values
      (1,true,'call','promise',today),
      (3,true,'whatsapp','negotiation',monday),
      (4,true,'email','promise',sp_midnight(local_today()-39)-interval '1 microsecond'),
      (8,true,'in_person','negotiation',monday-interval '1 microsecond'),
      (108,false,'call','promise',now()),(108,true,'call','note',now()),
      (7,true,'call','note',now()),(7,false,'email','contact',now()),
      (7,true,'system','contact',now()),(7,true,'call','promise',now()+interval '1 day'),
      (10,true,'whatsapp','contact',first_day),
      (11,true,'call','no_contact',now()),(11,true,'email','contact',now()),
      (12,true,'in_person','contact',now()),(11,true,null,'no_contact',now()),
      (12,true,'unknown','contact',now()),(11,true,'call','contact',first_day-interval '1 microsecond'),
      (12,true,'whatsapp','contact',now()+interval '1 day'),
      (2,true,'email','contact',now()),(29,true,'call','contact',now()),(30,true,'call','contact',now()),
      (9,true,'email','promise',now()),(101,true,'call','negotiation',now())
    ) a(id,authored,channel,outcome,moment) join collection_cases cc on cc.id=a.id;
    -- AR counts as follow-up, never as an explicit review.
    insert into private.collection_notice_events(unit_id,patient_id,case_id,case_ids,kind,note,actor_id,author,occurred_at)
    values (1,4,104,array[4,104],'ar_pending','Teste','${actor(1)}','Teste',now()),
      (1,5,5,array[5,105],'ar_pending','Teste','${actor(1)}','Teste',sp_midnight(local_today()-8));
  `);

  const a = {code:sor,eligible:8,awaiting:2,followed:6,multiple:5,reviewedWeek:0,
    over90:3,reviewed90:0,attempts:7,missingChannel:3};
  const b = {...empty(sal),eligible:1,followed:1,attempts:1};
  await login(1);
  assert.deepEqual(await goals(),{units:[a]});
  await comparePages(sor);
  await login(2);
  assert.deepEqual(await goals(null),{units:[b]});
  await comparePages(sal);
  await login(4);
  assert.deepEqual(await goals("todas"),{units:[a]});
  await login(5);
  for (const code of [undefined,null,"","todas"]) assert.deepEqual(await goals(code),{units:[a,b]});
  assert.deepEqual(await goals(sal),{units:[b]});

  // Neither a recent contact nor an AR event is a review. Verify both scope and source.
  for (const user of [3,6,7,8,9]) {
    await login(user);
    await assert.rejects(review(1,true),denied);
    await assert.rejects(review(1),denied);
  }
  await db.exec(`reset role; update profiles set operational_area='none' where user_id='${actor(1)}'`);
  await login(1);
  await assert.rejects(goals(),denied);
  await assert.rejects(review(1,true),denied);
  for (const area of ["reminders","invoices","collections","financeiro"]) {
    await db.exec(`reset role; update profiles set operational_area='${area}' where user_id='${actor(1)}'`);
    await login(1);
    assert.deepEqual(await goals(),{units:[a]});
    assert.deepEqual(await review(1),{history:[],canRegister:true});
  }
  await assert.rejects(db.query("select * from private.collection_reviews"),denied);
  await assert.rejects(db.query("insert into private.collection_reviews default values"),denied);
  await assert.rejects(db.query("delete from private.collection_reviews"),denied);
  await assert.rejects(db.query("select private.collection_review(2,true)"),denied);
  for (const id of [null,2,6,9,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,29,30,101,109,999]) {
    await assert.rejects(review(id,true),denied);
    await assert.rejects(review(id),denied);
  }
  assert.deepEqual(await review(7),{history:[],canRegister:false});
  await assert.rejects(review(7,true),{code:"55000"});
  await db.exec(`reset role;
    create temp table before_cases as select * from collection_cases;
    create temp table before_contacts as select * from collection_interactions;
    -- Monday at local midnight is included. The preceding instant is not.
    with edges as (select date_trunc('week',local_today()::timestamp)::date as monday)
    insert into private.collection_reviews(unit_id,case_id,actor_id,day,recorded_at,actor_name)
      select 1,x.id,'${actor(4)}',(x.moment at time zone 'America/Sao_Paulo')::date,x.moment,'Gestão anterior'
      from edges cross join lateral (values
        (3,sp_midnight(monday)),(8,sp_midnight(monday)-interval '1 microsecond'),
        (4,sp_midnight(local_today()-39)-interval '1 microsecond'),(5,sp_midnight(local_today()-8))
      ) x(id,moment);
  `);
  await login(1);
  assert.deepEqual(await goals(),{units:[{...a,reviewedWeek:1,reviewed90:1}]});
  // Only the exact overdue bill qualifies on D+91. Reviewing its sibling covers the week.
  assert.equal((await review(104,true)).canRegister,false);
  assert.deepEqual(await goals(),{units:[{...a,reviewedWeek:2,reviewed90:1}]});
  const first=await review(1,true);
  assert.equal(first.canRegister,false);
  assert.equal(first.history.length,1);
  const event=first.history[0];
  assert.deepEqual(Object.keys(event).sort(),["actor","at","day"]);
  assert.equal(event.actor,"Operação A");
  assert.equal(event.day,new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",
    year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(event.at)));
  assert.deepEqual(await review(1),first);
  assert.deepEqual(await review(1,true),first);
  assert.deepEqual(await goals(),{units:[{...a,reviewedWeek:3,reviewed90:2}]});
  await login(4);
  assert.deepEqual(await review(1,true),first);
  const history=await review(4,true);
  assert.equal(history.history.length,2);
  assert.equal(history.history[1].actor,"Gestão anterior");
  assert.ok(history.history[0].day>history.history[1].day);
  assert.deepEqual(await goals(),{units:[{...a,reviewedWeek:3,reviewed90:3}]});
  // A standalone review counts as a follow-up but does not create a contact or mutate a case.
  await review(28,true);
  assert.deepEqual(await goals(),{units:[{...a,followed:7,reviewedWeek:3,reviewed90:3}]});
  await login(2);
  await assert.rejects(review(1),denied);
  assert.deepEqual(await review(2),{history:[],canRegister:true});
  await db.exec("reset role");
  assert.deepEqual((await db.query("select actor_id from private.collection_reviews where case_id=1")).rows,
    [{actor_id:actor(1)}]);
  for (const [base,current] of [["before_cases","collection_cases"],["before_contacts","collection_interactions"]]) {
    const diff=await db.query(`(select * from ${base} except all select * from ${current})
      union all (select * from ${current} except all select * from ${base})`);
    assert.deepEqual(diff.rows,[]);
  }
  await db.exec(`update collection_cases set status='paid' where id=104;
    update profiles set full_name='Nome alterado' where user_id='${actor(1)}';`);
  await login(5);
  assert.deepEqual(await review(1),first);
  await assert.rejects(review(104,true),denied);
  assert.deepEqual(await goals(sor),{units:[{...a,followed:7,multiple:4,reviewedWeek:2,reviewed90:3}]});

  // Paid records leave the cohort. Authored attempts stay in the month, not limited to one page.
  await db.exec(`reset role;
    update collection_cases set status='paid' where id in (1,10);
    update units set is_active=false where id=2;
    select private.test_create_reminder_installment(n,local_today()-8) from generate_series(1000,1301) n;
    insert into collection_cases(id,unit_id,installment_id,status,patient_unit_id,eligible_at)
      select id,unit_id,id,'pending_contact',payment_plan_id,due_date+4 from installments where id>=1000;
  `);
  await login(5);
  await assert.rejects(goals(sal),denied);
  assert.deepEqual(await goals(),{units:[{...a,eligible:308,awaiting:3,followed:5,multiple:3,
    reviewedWeek:1,over90:2,reviewed90:2}]});
  await comparePages(sor);
  console.log("Collection goals passed. Access, portfolios, SP dates, AR, channels, explicit reviews, idempotency and pagination.");
} finally {
  await db.close();
}
