// In-memory PostgreSQL. No credentials, HTTP calls or production data.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const path = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : "@electric-sql/pglite");
const db = new PGlite();
const migration = await readFile(new URL("../supabase/migrations/20261222163300_renegotiation_tracking.sql", import.meta.url), "utf8");
const history = await readFile(new URL("../supabase/migrations/20261222163646_renegotiation_history.sql", import.meta.url), "utf8");
const migrations = new URL("../supabase/migrations/", import.meta.url);
const channelFile = (await readdir(migrations)).find(file => file.endsWith("_renegotiation_channel.sql"));
assert.ok(channelFile);
const channelMigration = await readFile(new URL(channelFile, migrations), "utf8");
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const list = (code = null) => scalar("select public.get_renegotiations($1)", [code]);
const get = (id) => scalar("select public.get_renegotiation($1)", [id]);
const save = (id, rev, change) => scalar("select public.save_renegotiation($1,$2,$3)", [id, rev, JSON.stringify(change)]);
const login = (n) => db.exec(`reset role; set role authenticated;
  set request.jwt.claim.sub='00000000-0000-0000-0000-00000000000${n}'`);
const simulate = async sql => {
  await db.exec("reset role");
  await db.exec(sql);
  await login(1);
};

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create schema private;
    grant usage on schema auth, private to authenticated;
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    create table public.units(id bigint primary key,code text,name text,is_active boolean default true);
    insert into public.units(id, code, name) values (1,'sorocaba','Teste A'), (2,'salto_de_pirapora','Teste B');
    create table public.profiles(user_id uuid primary key,full_name text,role text,operational_area text,is_active boolean);
    insert into public.profiles values
      ('00000000-0000-0000-0000-000000000001','Operadora A','membro','collections',true),
      ('00000000-0000-0000-0000-000000000002','Operadora B','membro','collections',true),
      ('00000000-0000-0000-0000-000000000003','Suporte','suporte','support',true),
      ('00000000-0000-0000-0000-000000000004','Supervisão','gestora','collections',true);
    create function private.has_unit_access(u bigint) returns boolean language sql as $$
      select right(auth.uid()::text,1)::int in (u,3,4)
    $$;
    create function private.current_user_can_manage_collections(u bigint) returns boolean language sql as $$
      select right(auth.uid()::text,1)::int=u
    $$;
    create function private.is_clinicorp_case_verified(c bigint, freshness interval) returns boolean language sql as $$
      select c<>16
    $$;
    create function private.clinicorp_posting_day(s text) returns date language sql as $$ select left(s,10)::date $$;
    create function private.fiscal_clinicorp_day(s text) returns date language sql as $$ select left(s,10)::date $$;
    create table private.clinicorp_sync_control(singleton boolean, seeded_at timestamptz);
    insert into private.clinicorp_sync_control values(true,now()-interval '1 day');
    create table public.patients (id bigint primary key, full_name text);
    create table public.patient_units(id bigint primary key,unit_id bigint,patient_id bigint,clinicorp_patient_id text);
    create table public.payment_plans(id bigint primary key,unit_id bigint,patient_unit_id bigint,
      payment_method text default 'boleto',source text default 'clinicorp');
    create table public.installments(id bigint primary key,unit_id bigint,payment_plan_id bigint,clinicorp_installment_id text,
      due_date date,expected_amount numeric,paid_amount numeric default 0,status text default 'overdue',
      clinicorp_source_state text default 'open',confirmed_at timestamptz,source text default 'clinicorp');
    create table public.clinicorp_payment_snapshot(unit_id bigint,clinicorp_patient_id text,clinicorp_payment_id text,
      patient_name text,amount numeric,due_date date,posting_day date,raw jsonb default '{}',
      payment_form text default 'Boleto',source_presence text default 'present',source_presence_checked_at timestamptz default now(),
      payment_received boolean default false,payment_confirmed boolean default false,cancelled boolean default false,
      primary key(unit_id,clinicorp_payment_id));
    create table public.payments(unit_id bigint,installment_id bigint,source text,status text,reversed_at timestamptz);
    create table public.collection_cases(id bigint primary key,unit_id bigint,patient_unit_id bigint,installment_id bigint,
      status text default 'pending_contact',eligible_at date,closed_at timestamptz);
    create table public.collection_interactions(id bigint generated by default as identity primary key,
      unit_id bigint,collection_case_id bigint,performed_by uuid,outcome text,notes text,channel text,
      occurred_at timestamptz default now(),renegotiated_debt_amount numeric);
    create function public.register_collection_interaction(
      p_case_id bigint,p_outcome text,p_notes text,p_next_action_at timestamptz default null,p_channel text default 'call'
    ) returns bigint language plpgsql security definer set search_path='' as $$
    declare interaction bigint;
    begin
      insert into public.collection_interactions(unit_id,collection_case_id,performed_by,outcome,notes,channel)
        select unit_id,id,auth.uid(),p_outcome,p_notes,p_channel from public.collection_cases
        where id=p_case_id and status not in ('closed','paid') returning id into strict interaction;
      update public.collection_cases set status=case when p_outcome='renegotiated' then 'closed' else 'negotiating' end,
        closed_at=case when p_outcome='renegotiated' then now() end where id=p_case_id;
      return interaction;
    end;
    $$;

    set timezone='America/Sao_Paulo';
    insert into public.patients values(1,'Teste 1'),(2,'Teste 2'),(3,'Teste 3');
    insert into public.patient_units values(1,1,1,'P1'),(2,2,2,'P2'),(3,1,3,'P3');
    insert into public.payment_plans(id,unit_id,patient_unit_id) select id,unit_id,id from public.patient_units;
    insert into public.installments(id,unit_id,payment_plan_id,clinicorp_installment_id,due_date,expected_amount) values
      (12,1,1,'12',current_date-45,180),(13,1,1,'13',current_date-20,120),
      (14,1,1,'14',current_date-18,50),(16,1,1,'16',current_date-20,60),
      (22,2,2,'22',current_date-20,130),(32,1,3,'32',current_date-20,70),
      (41,1,1,'41',current_date,100),(42,1,1,'42',current_date+30,120),
      (43,1,3,'43',current_date,100);
    insert into public.clinicorp_payment_snapshot(unit_id,clinicorp_patient_id,clinicorp_payment_id,
        patient_name,amount,due_date,posting_day)
      select i.unit_id,pu.clinicorp_patient_id,i.clinicorp_installment_id,p.full_name,i.expected_amount,i.due_date,
        least(current_date,i.due_date-10)
      from public.installments i join public.patient_units pu on pu.id=i.payment_plan_id
      join public.patients p on p.id=pu.patient_id;
    insert into public.collection_cases(id,unit_id,patient_unit_id,installment_id,eligible_at)
      select id,unit_id,payment_plan_id,id,due_date+4 from public.installments where due_date<current_date;
  `);
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(history);
  await db.exec(history);
  const signals = await readFile(new URL("../supabase/migrations/20261222165207_renegotiation_review_signals.sql",import.meta.url),"utf8");
  await db.exec(signals);
  await db.exec(signals);
  await db.exec(channelMigration);
  await db.exec(channelMigration);
  await db.exec("set role anon");
  await assert.rejects(list(), { code: "42501" });
  await assert.rejects(scalar("select private.ra_import_history()"), { code: "42501" });
  await login(3);
  await assert.rejects(list(), { code: "42501" });
  await login(1);
  await assert.rejects(list("salto_de_pirapora"), { code: "42501" });
  await assert.rejects(get("c:22"), { code:"42501" });
  await assert.rejects(db.query("select * from private.ra_records"), { code: "42501" });
  const initial = await get("c:12");
  const today = await scalar("select current_date::text");
  const later = await scalar("select (current_date+30)::text");
  assert.equal(initial.today, today);
  assert.equal(initial.row.patientKey, "P1");
  assert.ok(initial.choices.every(t => !["22", "32", "43"].includes(t.id)));
  const contact = { action: "contact", day: today, note: "Proposta em avaliação", offered: 150, originals: ["12"] };
  const id = await save("c:12", initial.row.revision, contact);
  const firstRevision = (await get(id)).row.revision;
  for (const channel of [null, "", "system", "sms", "call ", 1, ["email"], { key: "email" }]) {
    await assert.rejects(save(id, firstRevision, { ...contact, channel }), { code: "22023" });
  }
  assert.equal((await get(id)).row.revision, firstRevision);
  const channels = ["call", "whatsapp", "in_person", "email"];
  for (const channel of channels) {
    await save(id, (await get(id)).row.revision, { ...contact, channel });
  }
  await db.exec("reset role");
  assert.deepEqual(await scalar(`select jsonb_agg(channel order by id) from public.collection_interactions
    where collection_case_id=12 and outcome='negotiation'`), ["call", ...channels]);
  await login(1);
  const pending = (await get(id)).row;
  assert.equal(pending.status, "negotiating");
  assert.equal(pending.responsible, "Operadora A");
  await assert.rejects(save(id, initial.row.revision, contact), { code:"40001" });
  await assert.rejects(db.query("select public.register_collection_interaction(12,'renegotiated','Fechamento direto')"),
    { code:"22023" });
  const close = { action: "close", note: "Acordo confirmado", day: today, originals: ["12","13"],
    offered: 220, promised: today, parts: [{id:"41", due:today, amount:100}, {id:"42", due:later, amount:120}] };
  await assert.rejects(save(id, pending.revision, { ...close, offered: 221 }), { code:"22023" });
  await assert.rejects(save(id, pending.revision, { ...close, originals: ["12","32"] }), { code:"22023" });
  await assert.rejects(save(id, pending.revision, { ...close, originals: ["12","16"] }), { code:"55000" });
  await assert.rejects(save(id, pending.revision, { ...close, parts: [{...close.parts[0],id:"43"}, close.parts[1]] }),
    { code:"22023" });
  await login(4);
  assert.equal((await get(id)).row.canEdit,false);
  await assert.rejects(save(id, pending.revision, close), { code: "42501" });
  await login(1);
  const agreement = await save(id, pending.revision, close);
  await db.exec("reset role");
  assert.deepEqual(await scalar(`select jsonb_agg(channel order by id) from public.collection_interactions
    where outcome='renegotiated'`), ["call", "call"]);
  await login(1);
  const waiting = (await get(agreement)).row;
  assert.equal(waiting.status,"waiting");
  assert.equal(waiting.late,0);
  assert.equal(waiting.original,300);
  assert.equal(waiting.offered,220);
  assert.equal(waiting.received,0);
  assert.equal(waiting.parts.length,2);
  assert.equal((await get("c:13")).row.id,agreement);
  assert.equal((await scalar("select public.get_renegotiation_alerts()")).late,0);
  await assert.rejects(save("c:14",0,{...close,originals:["14"]}), { code:"22023" });
  await assert.rejects(save("c:14",0,{...close,originals:["14","13"]}), { code:"22023" });
  assert.equal((await list()).rows.length,1);
  await login(2);
  assert.deepEqual((await list()).rows,[]);
  await assert.rejects(get(agreement), { code:"42501" });
  // Simulate the passage of 31 days while keeping the local and remote snapshots aligned.
  await simulate(`
    update private.ra_records set day=current_date-40,promised=current_date-31 where phase='closed';
    update private.ra_parts set due=due-31;
    update public.clinicorp_payment_snapshot set due_date=due_date-31 where clinicorp_payment_id in ('41','42');
    update public.installments set due_date=due_date-31 where id in (41,42);
  `);
  const unpaid = (await get(agreement)).row;
  assert.equal(unpaid.status,"unpaid");
  assert.equal(unpaid.late,2);
  await simulate(`
    update public.installments set status='paid', paid_amount=expected_amount, clinicorp_source_state='paid',
      confirmed_at=now() where id=41;
    update public.clinicorp_payment_snapshot set payment_confirmed=true,payment_received=true,
      raw=jsonb_build_object('ReceivedDate',current_date-2) where clinicorp_payment_id='41';
  `);
  const paid = (await get(agreement)).row;
  assert.equal(paid.status,"paid");
  assert.equal(paid.late,1);
  assert.equal(paid.parts[1].overdue,true);
  assert.equal(paid.received,100);
  const manual = {action:"manual", number:2, day:today, note:"Recibo conferido no caixa"};
  await assert.rejects(save(agreement,paid.revision,{...manual, number:1}), { code:"22023" });
  await assert.rejects(save(agreement,paid.revision,{...manual, day:later}), { code:"22023" });
  await save(agreement,paid.revision,manual);
  const settled = (await get(agreement)).row;
  assert.equal(settled.late,0);
  assert.equal(settled.received,220);
  assert.equal(settled.parts[1].manual,true);
  await save(agreement,settled.revision,{action:"undo", number:2, note:"Correção de recebimento"});
  const corrected = (await get(agreement)).row;
  assert.equal(corrected.received,100);
  assert.equal(corrected.late,1);
  assert.equal((await scalar("select public.get_renegotiation_alerts()")).late,1);
  await save(agreement,corrected.revision,manual);
  await simulate(`
    update public.installments set status='paid', paid_amount=expected_amount, clinicorp_source_state='paid',
      confirmed_at=now() where id=42;
    update public.clinicorp_payment_snapshot set payment_confirmed=true,payment_received=true,
      raw=jsonb_build_object('ReceivedDate',current_date) where clinicorp_payment_id='42';
  `);
  const synced = (await get(agreement)).row;
  assert.equal(synced.received,220);
  assert.equal(synced.parts[1].manual,false);
  await simulate("insert into public.payments values(1,42,'clinicorp','reversed',now())");
  const reversed = await get(agreement);
  assert.equal(reversed.row.received,100);
  assert.equal(reversed.row.review,true);
  assert.equal(reversed.row.parts[1].overdue,false);
  assert.ok(reversed.events.some(e => e.note.includes("Correção de recebimento")));
  // Outside LYVRA, the original due date and face value can belong to the same ID.
  await simulate(`
    insert into public.clinicorp_payment_snapshot(unit_id,clinicorp_patient_id,clinicorp_payment_id,
      patient_name,amount,due_date,posting_day,raw,payment_received,payment_confirmed)
    values(1,'P4','51','Externo',90,'2026-01-15','2025-10-01',
      '{"OriginalDueDate":"2025-12-10","OriginalAmount":110,"ReceivedDate":"2026-01-15"}',true,true);
    insert into private.ra_records(id,unit_id,patient_key,patient_name,phase,day,suggested_ids) values
      ('h:1',1,'P4','Externo','review','2026-01-01',array['51']),
      ('h:2',1,'P4','Externo','review','2026-01-03',array['51']);
  `);
  assert.equal((await list()).rows.find(row=>row.id==="h:1").suggestedPaidDay,"2026-01-15");
  const review = await get("h:1");
  assert.equal(review.row.status,"review");
  assert.equal(review.row.received,0);
  assert.equal(review.choices.find(t => t.id==="prior:51").amount,110);
  const confirm = { action:"close", day:"2026-01-01", note:"Conferido no contrato original",
    originals:["prior:51"], offered:90, promised:"2026-01-15", parts:[{id:"51", due:"2026-01-15", amount:90}] };
  await assert.rejects(save("h:1",0,{...confirm,day:"2025-12-31"}), { code:"22023" });
  await save("h:1",0,confirm);
  const imported = (await get("h:1")).row;
  assert.equal(imported.status,"paid");
  assert.equal(imported.original,110);
  assert.equal(imported.received,90);
  assert.equal(imported.responsible,null,"Reviewer should not be credited with the agreement");
  await assert.rejects(save("h:2",0,confirm), { code:"22023" });
  await save("h:2",0,{action:"dismiss",note:"Mesmo acordo já verificado"});
  assert.equal((await list()).rows.some(r => r.id==="h:2"),false);
  // Closing before issuance must not match a different payment by patient alone.
  const unlinked = await save("c:32",0,{ ...close,originals:["32"],offered:100,
    parts:[{id:null,due:today,amount:100}] });
  await simulate(`
    update public.installments set status='paid', paid_amount=expected_amount, clinicorp_source_state='paid',
      confirmed_at=now() where id=43;
    update public.clinicorp_payment_snapshot set payment_confirmed=true,payment_received=true,
      raw=jsonb_build_object('ReceivedDate',current_date) where clinicorp_payment_id='43';
  `);
  const needsLink = (await get(unlinked)).row;
  assert.equal(needsLink.review,true);
  assert.equal(needsLink.received,0);
  await save(unlinked,needsLink.revision,{action:"link",note:"Conferido o boleto emitido",
    parts:[{id:"43",due:today,amount:100}]});
  const linked = (await get(unlinked)).row;
  assert.equal(linked.review,false);
  assert.equal(linked.status,"paid");
  assert.equal(linked.received,100);
  await db.exec("reset role");
  await db.exec(`insert into public.clinicorp_payment_snapshot(unit_id,clinicorp_patient_id,clinicorp_payment_id,
      patient_name,amount,due_date,posting_day,raw)
    values(1,'P5','70','Teste histórico',300,'2026-01-19','2026-01-05',
      '{"OriginalDueDate":"2025-12-19","OriginalAmount":350,"z_Inserted_Date":"2026-01-05"}')`);
  assert.equal(await scalar("select private.ra_import_history()"),1);
  assert.equal(await scalar("select private.ra_import_history()"),0);
  await login(1);
  const recovered = await get("h:1:P5:2026-01-05");
  assert.equal(recovered.row.status,"review");
  assert.equal(recovered.row.responsible,null);
  assert.equal(recovered.originals[0].id,"prior:70");
  assert.equal(recovered.choices.find(t => t.id==="70").suggested,true);
  assert.equal((await list()).rows.find(row=>row.id===recovered.row.id).suggestedLate,1);
  const search = await scalar("select public.get_renegotiation_patients('histórico','sorocaba')");
  assert.equal(search.length,1);
  assert.equal(search[0].count,1);
  assert.match(search[0].id,/^x:1:/);
  await assert.rejects(scalar("select public.get_renegotiation_patients('histórico','salto_de_pirapora')"), {code:"42501"});
  const extra = await get(search[0].id);
  assert.equal(extra.row.status,"review");
  assert.equal(extra.row.responsible,null);
  assert.equal((await list()).rows.some(r => r.id===search[0].id),false);
  await save(search[0].id,0,{action:"close",note:"Conferido com o controle antigo",day:"2026-01-05",
    promised:"2026-01-19",originals:["prior:70"],offered:300,parts:[{id:"70",due:"2026-01-19",amount:300}]});
  assert.equal((await get(search[0].id)).row.status,"unpaid");
  await assert.rejects(save(recovered.row.id,0,{...confirm,originals:["prior:70"]}),{code:"22023"});
  console.log("Renegotiations passed. Unit access, contact channels, agreements, claims, daily status, receipts, reversal, audit.");
} finally {
  await db.close();
}
