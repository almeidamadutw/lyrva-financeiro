// Isolated PostgreSQL only. All people, installments and source responses are synthetic.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const path = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : "@electric-sql/pglite");
const db = new PGlite();
const read = file => readFile(new URL("../" + file, import.meta.url), "utf8");
const login = user => db.exec(`reset role; set role authenticated;
  set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000${user}';`);
const page = async (portfolio, unit = null, after = 0, limit = 300) =>
  (await db.query("select * from public.get_collection_portfolio_page($1,$2,$3,$4)",
    [unit, portfolio, after, limit])).rows;
const ids = rows => rows.map(row => row.id);

try {
  await db.exec(await read("tests/fixtures/payment-reminder-due-day-schema.sql"));
  const source = await read("supabase/migrations/20261019170000_use_clinicorp_installment_payment_form.sql");
  await db.exec(source.slice(source.indexOf("CREATE OR REPLACE FUNCTION"), source.indexOf("REVOKE ALL")));
  await db.exec(`
    grant usage on schema private to authenticated;
    alter table profiles add role text default 'membro', add operational_area text default 'financeiro',
      add full_name text default 'Equipe de teste';
    alter table collection_cases add patient_unit_id bigint, add eligible_at date, add responsible_user_id uuid,
      add protested_at timestamptz, add notes text default 'Nota de teste', add updated_at timestamptz default now(),
      add unique (installment_id);
    insert into profile_units values ('00000000-0000-0000-0000-000000000001', 4);
    select private.test_create_reminder_installment(n, (now() at time zone 'America/Sao_Paulo')::date - 65,
      case n when 2 then 2 when 28 then 4 else 1 end)
    from generate_series(1,31) n;
    -- Same person across two units. A single title in B must stay in the single portfolio.
    update patient_units set patient_id = 1 where id = 2;
    -- Two titles in different months for patient 1, three for patient 3.
    -- Distinct IDs on the same day for the same value still represent two titles.
    insert into installments(id, unit_id, payment_plan_id, installment_number, clinicorp_installment_id, due_date, expected_amount)
    values (102, 1, 1, 2, 'new-102', (now() at time zone 'America/Sao_Paulo')::date - 1, 42.11),
      (103, 1, 3, 2, 'new-103', (now() at time zone 'America/Sao_Paulo')::date - 22, 85.57),
      (104, 1, 3, 3, 'new-104', (now() at time zone 'America/Sao_Paulo')::date - 22, 85.57);
    insert into clinicorp_payment_snapshot(unit_id, clinicorp_payment_id, clinicorp_patient_id, due_date, amount)
    select unit_id, clinicorp_installment_id, 'patient-' || payment_plan_id, due_date, expected_amount
    from installments where id > 100;
    insert into collection_cases (id, unit_id, installment_id, status, patient_unit_id, eligible_at)
    select id, unit_id, id, 'pending_contact', payment_plan_id,
      (now() at time zone 'America/Sao_Paulo')::date + case when id = 102 then 2 else 0 end
    from installments;

    update installments set status = 'paid' where id = 4;
    update installments set status = 'cancelled' where id = 5;
    update installments set status = 'refunded' where id = 6;
    update installments set paid_amount = expected_amount where id = 7;
    update installments set due_date = (now() at time zone 'America/Sao_Paulo')::date + (id::int - 8) where id in (8,9);
    update installments set clinicorp_source_state = 'missing' where id = 10;
    update collection_cases set status = 'closed' where id = 11;
    update collection_cases set status = 'paid' where id = 12;
    update patient_units set is_active = false where id = 13;
    update patient_units set settled_at = now() where id = 14;
    update patient_units set clinicorp_patient_id = null where id = 15;
    update payment_plans set status = 'cancelled' where id = 16;
    update payment_plans set archived_at = now() where id = 17;
    update payment_plans set payment_method = 'pix' where id in (18,20);
    update clinicorp_payment_snapshot set payment_form = 'Pix' where clinicorp_payment_id = 'installment-18';
    update payment_plans set source = 'manual' where id = 19;
    update clinicorp_payment_snapshot set source_presence = 'missing' where clinicorp_payment_id = 'installment-22';
    update clinicorp_payment_snapshot set clinicorp_patient_id = 'other' where clinicorp_payment_id = 'installment-23';
    update clinicorp_payment_snapshot set payment_received = true where clinicorp_payment_id = 'installment-24';
    update clinicorp_payment_snapshot set amount = 0 where clinicorp_payment_id = 'installment-25';
    update clinicorp_payment_snapshot set source_presence_checked_at = now() - interval '2 years'
      where clinicorp_payment_id = 'installment-26';
    update installments set paid_amount = 10.11 where id = 27;
    update installments set source = 'import' where id = 29;
    update payment_plans set patient_unit_id = 1 where id = 30;
    update clinicorp_payment_snapshot set cancelled = true where clinicorp_payment_id = 'installment-31';
    update clinicorp_payment_snapshot set payment_confirmed = true where clinicorp_payment_id = 'new-104';
  `);
  const migration = await read("supabase/migrations/20261223124703_collection_portfolio_page.sql");
  await db.exec(migration);
  await db.exec(migration);
  await assert.rejects(page("one"), { code: "42501" });
  await db.exec("set role anon");
  await assert.rejects(page("one"), { code: "42501" });
  await login(3);
  await assert.rejects(page("one"), { code: "42501" });
  await login(1);
  await assert.rejects(page("one", "salto_de_pirapora"), { code: "42501" });
  await assert.rejects(page("one", "inactive_test"), { code: "42501" });
  await assert.rejects(page("all"), { code: "22023" });
  await assert.rejects(page(null), { code: "22023" });

  const singles = await page("one");
  assert.deepEqual(ids(singles), [20,21,22,23,24,25,26,27,31]);
  assert.ok(singles.every(row => row.overdue_count === 1 && row.unit_id === 1));
  assert.deepEqual(ids(singles.filter(row => row.source_verified_at)), [20,21]);
  assert.equal(Number(singles.find(row => row.id === 27).open_amount), 89.89);
  const multiple = await page("multiple", "sorocaba");
  assert.deepEqual(ids(multiple), [1,3,102,103,104]);
  assert.deepEqual(multiple.map(row => row.overdue_count), [2,3,2,3,3]);
  assert.deepEqual(ids(multiple.filter(row => row.source_verified_at)), [1,3,102,103]);
  assert.equal(multiple[0].is_eligible, true);
  assert.ok(multiple[0].phone && multiple[0].notes);
  assert.equal(multiple[2].is_eligible, false);
  assert.equal(multiple[2].phone, null);
  assert.equal(multiple[2].notes, null);
  assert.equal(Number(multiple[2].open_amount), 42.11);
  assert.deepEqual(await page("multiple", null, null, 2), multiple.slice(0, 2));
  assert.deepEqual(await page("multiple", null, 3, 2), multiple.slice(2, 4));
  assert.deepEqual(await page("multiple", null, 103, 2), multiple.slice(4));
  assert.deepEqual(await page("multiple", null, 104, 2), []);
  assert.deepEqual(await page("one", null, 0, 0), singles.slice(0, 1));

  await login(2);
  assert.deepEqual(ids(await page("one")), [2]);
  assert.deepEqual(await page("multiple"), []);
  await db.exec(`reset role;
    insert into profile_units values ('00000000-0000-0000-0000-000000000001', 2);
    update profiles set role = 'gestora' where user_id = '00000000-0000-0000-0000-000000000001';`);
  await login(1);
  assert.deepEqual(ids(await page("one", "todas")), [2,...ids(singles)]);
  assert.deepEqual(await page("multiple"), multiple);

  // Paying one of two moves the remaining title to the single portfolio.
  await db.exec(`reset role;
    update installments set status = 'paid' where id = 102;
    select private.test_create_reminder_installment(n, (now() at time zone 'America/Sao_Paulo')::date - 20)
      from generate_series(1001,1301) n;
    insert into collection_cases (id, unit_id, installment_id, status, patient_unit_id, eligible_at)
      select id, unit_id, id, 'pending_contact', payment_plan_id, due_date + 5 from installments where id >= 1001;`);
  await login(1);
  assert.deepEqual(ids(await page("multiple")), [3,103,104]);
  assert.equal((await page("one"))[0].id, 1);
  assert.equal((await page("one", null, 1000, 999)).length, 300);
  assert.deepEqual(ids(await page("one", null, 1300, 999)), [1301]);
  await db.exec("reset role; update profiles set role = 'suporte'");
  await login(1);
  await assert.rejects(page("one"), { code: "42501" });
  console.log("Collection portfolios passed. Access, source checks, D+3, all months, payment, unit separation and cursor pagination.");
} finally {
  await db.close();
}
