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

const prepare = async (hubAccount, units) => (await db.query(
  "select public.lyvra_hub_prepare_profile($1, $2, 'membro', $3, 'invoices', true, 'Perfil de teste') as prepared",
  [hubAccount, subject, units],
)).rows[0].prepared;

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
      role text, operational_area text, is_active boolean default true
    );
    create table public.units (id integer primary key, is_active boolean, code text);
    create table public.profile_units (user_id uuid, unit_id integer);
    insert into public.units values (1, true, 'salto_de_pirapora'), (2, true, 'sorocaba');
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

  assert.equal(await prepare(account, ["salto"]), true);
  assert.equal(await prepare(account, ["salto", "sorocaba"]), false);
  await db.exec("update private.lyvra_hub_profile_intents set expires_at = now() - interval '1 minute'");
  assert.equal(await prepare(otherAccount, ["salto", "sorocaba"]), false);
  assert.equal(await prepare(account, ["salto", "sorocaba"]), true);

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
  assert.deepEqual((await db.query("select unit_id from public.profile_units where user_id = $1 order by unit_id", [subject])).rows, [{ unit_id: 1 }, { unit_id: 2 }]);
  assert.equal((await db.query("select count(*)::int as total from private.lyvra_hub_profile_intents")).rows[0].total, 0);
  await db.transaction(async tx => {
    await tx.query("insert into auth.users (id, email) values ($1, 'convite@exemplo.com')", [otherAccount]);
    assert.deepEqual((await tx.query("select user_id from private.invites_handled")).rows, [{ user_id: otherAccount }]);
  });
  console.log("Provisionamento do LYVRA verificado em PostgreSQL com vínculo tardio, convites e escopo.");
} finally {
  await db.close();
}
