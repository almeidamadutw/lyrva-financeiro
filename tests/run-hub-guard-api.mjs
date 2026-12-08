import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
if (!modulePath) throw new Error("Informe o caminho local de @electric-sql/pglite em LYVRA_PGLITE_MODULE.");
const { PGlite } = await import(modulePath);
const db = new PGlite();

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create function public.lyvra_hub_session_permitted() returns boolean
      language sql stable as 'select false';
    revoke execute on function public.lyvra_hub_session_permitted() from public;
    grant execute on function public.lyvra_hub_session_permitted() to authenticated;
  `);

  await db.exec(await readFile(new URL("../supabase/migrations/20261208133950_lyvra_hub_guard_api_roles.sql", import.meta.url), "utf8"));
  for (const role of ["anon", "service_role"]) {
    await db.exec(`set role ${role};`);
    const result = await db.query("select public.lyvra_hub_guard_api()");
    assert.equal(result.rows.length, 1);
  }

  await db.exec("set role authenticated;");
  await assert.rejects(
    db.query("select public.lyvra_hub_guard_api()"),
    error => error.code === "42501" && error.message.includes("CEO Club Hub"),
  );
  await db.exec(`
    reset role;
    create or replace function public.lyvra_hub_session_permitted() returns boolean
      language sql stable as 'select true';
    set role authenticated;
  `);
  assert.equal((await db.query("select public.lyvra_hub_guard_api()")).rows.length, 1);
  console.log("Hook do LYVRA verificado em PostgreSQL para anon, serviço e sessões de usuário.");
} finally {
  await db.close();
}
