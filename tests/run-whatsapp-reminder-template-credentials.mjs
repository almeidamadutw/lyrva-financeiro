// Optional isolated PostgreSQL check. See run-payment-reminder-due-day.mjs for PGlite setup.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : "@electric-sql/pglite");
const migration = (file) => readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
const db = new PGlite();

const lookup = async (unit) => {
  const result = await db.query("SELECT public.get_whatsapp_reminder_template_credentials($1) AS credentials", [unit]);
  return result.rows[0].credentials;
};

try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA private;
    GRANT USAGE ON SCHEMA private TO service_role;
    CREATE TABLE public.units (id bigint PRIMARY KEY, code text UNIQUE, is_active boolean);
    CREATE TABLE public.integration_connections (
      unit_id bigint REFERENCES public.units(id), provider text,
      secret_reference text, non_secret_config jsonb,
      UNIQUE (unit_id, provider)
    );
    GRANT SELECT ON public.units, public.integration_connections TO service_role;
    INSERT INTO public.units VALUES (1, 'unit_a', true), (2, 'unit_b', false), (3, 'unit_c', true);
    INSERT INTO public.integration_connections VALUES
      (1, 'whatsapp', 'private.whatsapp_embedded_credentials:1', '{"waba_id":"111111","phone_number_id":"222222"}'),
      (2, 'whatsapp', 'private.whatsapp_embedded_credentials:2', '{"waba_id":"333333","phone_number_id":"444444"}'),
      (3, 'whatsapp', 'private.whatsapp_embedded_credentials:3', '{"waba_id":"555555","phone_number_id":"666666"}');
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
  `);
  await db.exec(await migration("20261020113500_whatsapp_embedded_secure_credentials.sql"));
  await db.exec(`
    INSERT INTO private.whatsapp_embedded_credentials
      (unit_id,waba_id,phone_number_id,phone_display,token_cipher,token_iv,signup_event)
    VALUES
      (1,'111111','222222','fixture','cipher_a','iv_a','fixture'),
      (2,'333333','444444','fixture','cipher_b','iv_b','fixture'),
      (3,'555555','777777','fixture','cipher_c','iv_c','fixture');
  `);
  const sql = await migration("20261201131031_whatsapp_reminder_template_credentials.sql");
  await db.exec(sql);
  await db.exec(sql);
  await db.exec("SET ROLE service_role");
  assert.deepEqual(await lookup("unit_a"), {
    waba_id: "111111", phone_number_id: "222222", token_cipher: "cipher_a", token_iv: "iv_a",
  });
  assert.equal(await lookup("unit_b"), null);
  assert.equal(await lookup("unit_c"), null);
  assert.equal(await lookup("missing_unit"), null);
  await db.exec("RESET ROLE");
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(lookup("unit_a"), { code: "42501" });
    await db.exec("RESET ROLE");
  }
  console.log("Credential lookups, grants and migration reapplication passed.");
} finally {
  await db.close();
}
