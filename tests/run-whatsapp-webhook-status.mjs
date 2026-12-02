import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.LYVRA_PGLITE_MODULE;
if (!modulePath) throw new Error("Defina LYVRA_PGLITE_MODULE com o caminho para o módulo PGlite.");
const { PGlite } = await import(pathToFileURL(resolve(modulePath)));
const db = await PGlite.create();
const migrations = [
  "../supabase/migrations/20261201182926_whatsapp_reminder_internal_tests.sql",
  "../supabase/migrations/20261201182928_apply_whatsapp_delivery_status.sql",
];

await db.exec(`
  create role service_role;
  create role anon;
  create role authenticated;
  create schema private;
  create schema storage;
  grant usage on schema private to service_role;
  create table storage.buckets (
    id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
  );
  create table public.units (id bigint primary key, code text, is_active boolean);
  create table public.integration_connections (
    unit_id bigint, provider text, non_secret_config jsonb, secret_reference text
  );
  create table private.whatsapp_embedded_credentials (unit_id bigint, waba_id text, phone_number_id text);
  create function public.get_whatsapp_reminder_template_credentials(text) returns jsonb
  language sql as $$ select null::jsonb $$;
  create table public.message_events (
    unit_id bigint, channel text default 'whatsapp', external_message_id text unique,
    status text, sent_at timestamptz, delivered_at timestamptz, read_at timestamptz,
    failed_at timestamptz, last_error text, updated_at timestamptz
  );
  grant select on public.units, public.integration_connections to service_role;
  grant select, update on public.message_events to service_role;
  insert into public.units values (1,'salto_de_pirapora',true),(2,'sorocaba',true),(3,'inactive',false);
  insert into public.integration_connections (unit_id, provider, non_secret_config) values
    (1,'whatsapp','{"waba_id":"111111","phone_number_id":"121212"}'),
    (2,'whatsapp','{"waba_id":"222222","phone_number_id":"232323"}'),
    (3,'whatsapp','{"waba_id":"333333","phone_number_id":"343434"}');
  insert into public.message_events (unit_id, external_message_id, status) values
    (1,'wamid.legacy','processing'), (1,'wamid.cancelled','cancelled'), (3,'wamid.inactive','processing');
`);

for (const path of migrations) await db.exec(await readFile(new URL(path, import.meta.url), "utf8"));

const requestId = "023fcfbf-8ffc-4e63-8ba1-41220dee3a35";
const anotherRequestId = "023fcfbf-8ffc-4e63-8ba1-41220dee3a36";
await db.query(`insert into private.whatsapp_reminder_internal_tests
  (id, unit_id, requested_by, waba_id, phone_number_id, status) values
  ($1, 1, $1, '111111', '121212', 'submitting'),
  ($2, 1, $2, '111111', '121212', 'preparing')`, [requestId, anotherRequestId]);

async function callback(messageId, status, options = {}) {
  const { waba = "111111", phone = "121212", occurred = "2026-12-01T13:00:00Z", opaque = null, error = null } = options;
  await db.exec("set role service_role");
  try {
    await db.query("select public.apply_whatsapp_delivery_status($1,$2,$3,$4,$5,$6,$7)", [
      waba, phone, messageId, status, occurred, opaque, error,
    ]);
  } finally {
    await db.exec("reset role");
  }
}

async function testRun(id = requestId) {
  const { rows: [row] } = await db.query(`select status, external_message_id, provider_at, error_code
    from private.whatsapp_reminder_internal_tests where id = $1`, [id]);
  return row;
}

await callback("wamid.test", "sent", { opaque: requestId, waba: "222222", phone: "232323" });
await callback("wamid.test", "sent", { opaque: requestId, waba: "222222" });
assert.equal((await testRun()).external_message_id, null);
await callback("wamid.test", "sent", { opaque: requestId });
assert.equal((await testRun()).external_message_id, "wamid.test");
await callback("wamid.wrong", "read", { opaque: requestId });
assert.equal((await testRun()).status, "sent");
await callback("wamid.preparing", "sent", { opaque: anotherRequestId });
assert.equal((await testRun(anotherRequestId)).status, "preparing");
await callback("wamid.test", "failed", { error: "131026" });
assert.equal((await testRun()).error_code, "131026");
await callback("wamid.test", "delivered");
await callback("wamid.test", "sent");
await callback("wamid.test", "failed");
assert.equal((await testRun()).status, "delivered");
assert.equal((await testRun()).error_code, null);
await callback("wamid.test", "read", { opaque: requestId, occurred: "2026-12-01T13:05:00Z" });
await callback("wamid.test", "read", { occurred: "2026-12-01T13:06:00Z" });
assert.equal((await testRun()).provider_at.toISOString(), "2026-12-01T13:05:00.000Z");

await callback("wamid.legacy", "read", { waba: "222222", phone: "232323" });
assert.equal((await db.query("select status from public.message_events where external_message_id='wamid.legacy'")).rows[0].status, "processing");
await callback("wamid.legacy", "read", { occurred: "2026-12-01T13:04:00Z" });
await callback("wamid.legacy", "sent", { occurred: "2026-12-01T13:02:00Z" });
await callback("wamid.legacy", "delivered", { occurred: "2026-12-01T13:03:00Z" });
await callback("wamid.legacy", "failed", { error: "131026" });
await callback("wamid.cancelled", "read");
await callback("wamid.inactive", "read", { waba: "333333", phone: "343434" });
const { rows } = await db.query("select status, sent_at, delivered_at, read_at, failed_at, last_error from public.message_events order by external_message_id");
assert.equal(rows[0].status, "cancelled");
assert.equal(rows[1].status, "processing");
assert.deepEqual({
  ...rows[2],
  sent_at: rows[2].sent_at.toISOString(),
  delivered_at: rows[2].delivered_at.toISOString(),
  read_at: rows[2].read_at.toISOString(),
}, {
  status: "read", sent_at: "2026-12-01T13:02:00.000Z", delivered_at: "2026-12-01T13:03:00.000Z",
  read_at: "2026-12-01T13:04:00.000Z", failed_at: null, last_error: null,
});

for (const role of ["anon", "authenticated"]) {
  await db.exec(`set role ${role}`);
  await assert.rejects(
    db.query("select public.apply_whatsapp_delivery_status('111111','121212','wamid.test','read',now())"),
    /permission denied/,
  );
  await db.exec("reset role");
}

await db.close();
console.log("Signed webhook tracking: unit isolation, callback correlation, status order and permissions passed.");
