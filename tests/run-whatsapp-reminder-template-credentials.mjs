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

const connections = async () => (await db.query(`
  SELECT unit.code, connection.provider, connection.status, connection.non_secret_config AS config,
    connection.ctid::text AS version
  FROM public.integration_connections AS connection
  JOIN public.units AS unit ON unit.id = connection.unit_id
  ORDER BY unit.code, connection.provider
`)).rows;

try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA private;
    GRANT USAGE ON SCHEMA private TO service_role;
    CREATE TABLE public.units (id bigint PRIMARY KEY, code text UNIQUE, is_active boolean);
    CREATE TABLE public.integration_connections (
      unit_id bigint REFERENCES public.units(id), provider text, status text,
      secret_reference text, non_secret_config jsonb NOT NULL,
      UNIQUE (unit_id, provider)
    );
    GRANT SELECT ON public.units, public.integration_connections TO service_role;
    INSERT INTO public.units VALUES
      (1, 'salto_de_pirapora', true), (2, 'sorocaba', true),
      (3, 'mismatched_unit', true), (4, 'inactive_unit', false);
    INSERT INTO public.integration_connections VALUES
      (1, 'whatsapp', 'pending', 'private.whatsapp_embedded_credentials:1',
        '{"waba_id":"111111","phone_number_id":"222222","template_boleto_d1":"boleto_d1","mode":"coexistence"}'),
      (2, 'whatsapp', 'pending', 'private.whatsapp_embedded_credentials:2',
        '{"waba_id":"333333","phone_number_id":"444444","template_boleto_d1_status":"PENDING","template_language":"en_US"}'),
      (2, 'clinicorp', 'connected', NULL, '{"example":"keep"}'),
      (3, 'whatsapp', 'pending', 'private.whatsapp_embedded_credentials:3',
        '{"waba_id":"555555","phone_number_id":"666666"}'),
      (4, 'whatsapp', 'pending', 'private.whatsapp_embedded_credentials:4',
        '{"waba_id":"888888","phone_number_id":"999999"}');
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
  `);
  await db.exec(await migration("20261020113500_whatsapp_embedded_secure_credentials.sql"));
  await db.exec(`
    INSERT INTO private.whatsapp_embedded_credentials
      (unit_id,waba_id,phone_number_id,phone_display,token_cipher,token_iv,signup_event)
    VALUES
      (1,'111111','222222','fixture','cipher_a','iv_a','fixture'),
      (2,'333333','444444','fixture','cipher_b','iv_b','fixture'),
      (3,'555555','777777','fixture','cipher_c','iv_c','fixture'),
      (4,'888888','999999','fixture','cipher_d','iv_d','fixture');
  `);
  await db.exec(await migration("20261201131031_whatsapp_reminder_template_credentials.sql"));
  const before = await connections();
  const sql = await migration("20261201134016_map_verified_whatsapp_reminder_templates.sql");
  await db.exec(sql);
  const after = await connections();
  await db.exec(sql);
  assert.deepEqual(await connections(), after, "Reapplying must preserve identical row versions");
  const verifiedTemplates = { salto_de_pirapora: "lembrete_boleto", sorocaba: "lembrete_boleto_vespera" };
  for (const [index, previous] of before.entries()) {
    const previousConfig = previous.config;
    const current = after[index];
    const template = previous.provider === "whatsapp" ? verifiedTemplates[previous.code] : undefined;
    if (template) {
      assert.deepEqual(current.config, {
        ...previousConfig, template_boleto_d1: template, template_boleto_d1_status: "APPROVED", template_language: "pt_BR",
      });
      assert.equal(current.status, previous.status);
    } else {
      assert.deepEqual(current, previous, "Unrelated unit or integration must remain intact");
    }
  }

  await db.exec("SET ROLE service_role");
  assert.deepEqual(await lookup("salto_de_pirapora"), {
    waba_id: "111111", phone_number_id: "222222", token_cipher: "cipher_a", token_iv: "iv_a",
    template_name: "lembrete_boleto", template_language: "pt_BR",
  });
  assert.deepEqual(await lookup("sorocaba"), {
    waba_id: "333333", phone_number_id: "444444", token_cipher: "cipher_b", token_iv: "iv_b",
    template_name: "lembrete_boleto_vespera", template_language: "pt_BR",
  });
  assert.equal(await lookup("inactive_unit"), null);
  assert.equal(await lookup("mismatched_unit"), null);
  assert.equal(await lookup("missing_unit"), null);
  await db.exec("RESET ROLE");
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(lookup("salto_de_pirapora"), { code: "42501" });
    await db.exec("RESET ROLE");
  }
  console.log("Verified template mappings, credential lookups, grants and migration reapplication passed.");
} finally {
  await db.close();
}
