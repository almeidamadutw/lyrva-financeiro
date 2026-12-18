import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
if (!modulePath) throw new Error("Informe o caminho local de @electric-sql/pglite em LYVRA_PGLITE_MODULE.");
const { PGlite } = await import(modulePath);
const db = new PGlite();
const account = "00000000-0000-4000-8000-000000000001";
const otherAccount = "00000000-0000-4000-8000-000000000002";
const subject = "00000000-0000-4000-8000-000000000003";
const email = "hub-" + subject + "@acesso.lyvra.invalid";
const previousMigration = await readFile(new URL("../supabase/migrations/20261208133500_lyvra_hub_session.sql", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261209145021_lyvra_hub_finish_profiles_after_auth_metadata.sql", import.meta.url), "utf8");
const unifiedFinance = await readFile(new URL("../supabase/migrations/20261218180918_lyvra_unified_finance.sql", import.meta.url), "utf8");

const grant = { hubAccount: account, userId: subject, role: "membro", units: ["salto", "sorocaba"], area: "financeiro", isNew: true };
const prepare = async ({ hubAccount, userId, role, units, area, isNew }) => (await db.query(
  "select public.lyvra_hub_prepare_profile($1, $2, $3, $4, $5, $6, 'Perfil de teste') as prepared",
  [hubAccount, userId, role, units, area, isNew],
)).rows[0].prepared;
const validate = async ({ hubAccount, userId, role, units, area, isNew }) => (await db.query(
  "select public.lyvra_hub_validate_identity($1, $2, $3, $4, $5, $6) as valid",
  [hubAccount, userId, role, units, area, isNew],
)).rows[0].valid;
const legacy = ["collections", "reminders", "invoices"].map((area, index) => ({
  ...grant, area, units: ["salto"],
  hubAccount: "00000000-0000-4000-8000-00000000001" + index,
  userId: "00000000-0000-4000-8000-00000000002" + index,
}));
const checkLegacyScope = async member => {
  assert.equal(await validate(member), true);
  assert.equal(await validate({ ...member, hubAccount: otherAccount }), false);
  assert.equal(await validate({ ...member, units: ["sorocaba"] }), false);
  assert.equal(await validate({ ...member, units: grant.units }), false);
  assert.equal(await validate({ ...member, area: "financeiro" }), false);
  assert.equal(await validate({ ...member, area: null }), false);
  assert.equal(await validate({ ...member, role: "gestora" }), false);
};

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create schema private;
    create table auth.users (id uuid primary key, email text not null, raw_app_meta_data jsonb not null default '{}');
    create table auth.sessions (id uuid primary key);
    create table public.profiles (
      user_id uuid primary key references auth.users(id), email text, full_name text,
      role text not null, operational_area text not null, is_active boolean default true,
      constraint profiles_operational_area_check check (
        operational_area in ('none','reminders','collections','invoices','management','support'))
    );
    create table public.staff_invitations (
      role text not null, operational_area text not null,
      constraint staff_invitations_operational_area_check check (
        operational_area in ('none','reminders','collections','invoices','management'))
    );
    create table public.units (id integer primary key, is_active boolean, code text);
    create table public.profile_units (user_id uuid, unit_id integer);
    insert into public.units values (1, true, 'salto_de_pirapora'), (2, true, 'sorocaba'), (3, false, 'inativa');
    create table private.invites_handled (user_id uuid);
    create function private.handle_new_auth_user() returns trigger language plpgsql as $$
      begin
        insert into private.invites_handled values (new.id);
        return new;
      end;
    $$;
    create trigger on_auth_user_created after insert on auth.users
      for each row execute function private.handle_new_auth_user();
  `);
  const profileSql = previousMigration.split("-- Preserve the current native invitation trigger")[0];
  await db.transaction(tx => tx.exec(profileSql));
  await db.transaction(tx => tx.exec(migration));
  await db.transaction(tx => tx.exec(migration));

  // Preserve existing grants, including their exact area, account and unit scope.
  assert.equal(await prepare(grant), false);
  for (const member of legacy) {
    assert.equal(await prepare(member), true);
    await db.query(
      "insert into auth.users(id,email,raw_app_meta_data) values ($1,$2,jsonb_build_object('lyvra_hub_account',$3::text))",
      [member.userId, "hub-" + member.userId + "@acesso.lyvra.invalid", member.hubAccount],
    );
    await checkLegacyScope(member);
  }
  await db.transaction(tx => tx.exec(unifiedFinance));
  await db.transaction(tx => tx.exec(unifiedFinance));
  for (const member of legacy) {
    await checkLegacyScope(member);
    assert.equal(await prepare(member), true);
    assert.equal(await prepare({ ...member, area: "financeiro" }), false);
    assert.equal(await prepare({ ...member, units: grant.units }), false);
  }
  await db.exec("insert into public.staff_invitations values ('membro','financeiro')");
  await assert.rejects(db.exec("insert into public.staff_invitations values ('gestora','financeiro')"), { code: "23514" });

  for (const area of [null, "", "management", "support", "none", "invalida"]) {
    assert.equal(await prepare({ ...grant, area }), false);
  }
  for (const units of [[], ["inativa"], ["inexistente"], ["salto", "salto_de_pirapora"]]) {
    assert.equal(await prepare({ ...grant, units }), false);
  }
  for (const role of ["gestora", "ceo", "suporte"]) {
    assert.equal(await prepare({ ...grant, role }), false);
  }
  assert.equal(await prepare({ ...grant, isNew: false }), false);
  assert.equal(await prepare({ ...grant, units: ["salto"] }), true);
  assert.equal(await prepare({ ...grant, units: ["salto"], hubAccount: otherAccount }), false);
  assert.equal(await prepare(grant), false);
  await db.exec("update private.lyvra_hub_profile_intents set expires_at = now() - interval '1 minute'");
  assert.equal(await prepare({ ...grant, hubAccount: otherAccount }), false);
  assert.equal(await prepare(grant), true);

  const insertUser = tx => tx.query("insert into auth.users (id, email) values ($1, $2)", [subject, email]);
  const profileCount = async tx => (await tx.query(
    "select count(*)::int as total from public.profiles where user_id = $1", [subject],
  )).rows[0].total;
  await assert.rejects(db.transaction(insertUser), /não tem uma autorização ativa/);
  assert.equal(await profileCount(db), 0);
  await assert.rejects(db.transaction(async tx => {
    await insertUser(tx);
    await tx.query("update auth.users set raw_app_meta_data = jsonb_build_object('lyvra_hub_account', $2::text) where id = $1", [subject, otherAccount]);
  }), /não tem uma autorização ativa/);

  await db.transaction(async tx => {
    await insertUser(tx);
    assert.equal(await profileCount(tx), 0);
    await tx.query("update auth.users set raw_app_meta_data = jsonb_build_object('lyvra_hub_account', $2::text) where id = $1", [subject, account]);
  });
  assert.equal(await profileCount(db), 1);
  assert.deepEqual((await db.query("select role, operational_area from public.profiles where user_id = $1", [subject])).rows,
    [{ role: "membro", operational_area: "financeiro" }]);
  assert.deepEqual((await db.query("select unit_id from public.profile_units where user_id = $1 order by unit_id", [subject])).rows, [{ unit_id: 1 }, { unit_id: 2 }]);
  assert.equal((await db.query("select count(*)::int as total from private.lyvra_hub_profile_intents")).rows[0].total, 0);
  assert.equal(await prepare(grant), true);
  assert.equal(await validate({ ...grant, units: ["sorocaba", "salto-de-pirapora"] }), true);
  for (const mismatch of [{ hubAccount: otherAccount }, { units: ["salto"] }, { units: [...grant.units, "inativa"] },
    { role: "ceo" }, { area: null }, ...legacy.map(({ area }) => ({ area }))]) {
    assert.equal(await prepare({ ...grant, ...mismatch }), false);
    assert.equal(await validate({ ...grant, ...mismatch }), false);
  }
  await assert.rejects(db.query("update public.profiles set role='ceo' where user_id = $1", [subject]), { code: "23514" });
  await db.query("update public.profiles set is_active=false where user_id = $1", [subject]);
  assert.equal(await validate(grant), false);
  assert.equal(await prepare(grant), false);

  await db.transaction(async tx => {
    await tx.query("insert into auth.users (id, email) values ($1, 'convite@exemplo.com')", [otherAccount]);
    assert.deepEqual((await tx.query("select user_id from private.invites_handled")).rows, [{ user_id: otherAccount }]);
    await tx.query("insert into public.profiles(user_id,role,operational_area) values ($1,'membro','invoices')", [otherAccount]);
    await tx.query("insert into public.profile_units values ($1,2)", [otherAccount]);
  });
  const native = { ...grant, userId: otherAccount, units: ["sorocaba"], area: null, isNew: false };
  assert.equal(await validate(native), true);
  assert.equal(await validate({ ...native, isNew: true }), false);
  assert.equal(await validate({ ...native, units: grant.units }), false);
  console.log("Provisionamento financeiro do LYVRA verificado em PostgreSQL com perfis anteriores, vínculo tardio, convites e unidades.");
} finally {
  await db.close();
}
