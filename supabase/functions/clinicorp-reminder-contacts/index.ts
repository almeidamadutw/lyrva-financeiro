import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { retryAfterSeconds } from "../clinicorp-financial-sync/source-rate.mjs";
import { parseClinicorpPatientContact } from "./patient-contact.mjs";

const credentials = {
  sorocaba: ["CLINICORP_SOROCABA_USERNAME", "CLINICORP_SOROCABA_TOKEN"],
  salto_de_pirapora: ["CLINICORP_SALTO_USERNAME", "CLINICORP_SALTO_TOKEN"],
} as const;
type Unit = keyof typeof credentials;
type ContactJob = { patient_unit_id: number; clinicorp_patient_id: string; lease_token: string };
const units: Unit[] = ["sorocaba", "salto_de_pirapora"];
const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "cache-control": "no-store" },
});

async function validCronKey(incoming: string, expected: string) {
  if (!incoming || !expected) return false;
  const encode = new TextEncoder();
  const [actual, allowed] = await Promise.all([
    crypto.subtle.digest("SHA-256", encode.encode(incoming)),
    crypto.subtle.digest("SHA-256", encode.encode(expected)),
  ]);
  const allowedBytes = new Uint8Array(allowed);
  const difference = new Uint8Array(actual).reduce((sum, byte, i) => sum | (byte ^ allowedBytes[i]), 0);
  return difference === 0;
}

async function checkUnit(admin: SupabaseClient, unit: Unit, patientUnitId: number | null) {
  const { data: linked, error: unitError } = await admin.from("units").select("id")
    .eq("code", unit).eq("is_active", true).maybeSingle();
  if (unitError || !linked) return "unavailable";
  const { data: connection, error: connectionError } = await admin.from("integration_connections")
    .select("status,non_secret_config").eq("provider", "clinicorp").eq("unit_id", linked.id).maybeSingle();
  const subscriberId = connection?.non_secret_config?.subscriber_id;
  const [usernameKey, tokenKey] = credentials[unit];
  const username = Deno.env.get(usernameKey)?.trim(), token = Deno.env.get(tokenKey)?.trim();
  if (connectionError || connection?.status !== "connected" || typeof subscriberId !== "string" ||
    !subscriberId.trim() || !username || !token) return "unavailable";

  const { data, error: claimError } = await admin.rpc("claim_clinicorp_reminder_contact", {
    p_unit_code: unit, p_patient_unit_id: patientUnitId,
  });
  if (claimError) return "unavailable";
  if (!data) return "waiting";
  const job = data as ContactJob;
  const url = new URL("https://api.clinicorp.com/rest/v1/patient/get");
  url.searchParams.set("subscriber_id", subscriberId.trim());
  url.searchParams.set("PatientId", job.clinicorp_patient_id);

  let upstream: Response | undefined;
  try {
    upstream = await fetch(url, {
      headers: { accept: "application/json", authorization: `Basic ${btoa(`${username}:${token}`)}` },
      signal: AbortSignal.timeout(12000), redirect: "error",
    });
  } catch {
    // A transient provider failure leaves the last confirmed contact unchanged.
  }
  const { data: reserved, error: rateError } = await admin.rpc("record_payment_reminder_source_result", {
    p_unit_code: unit,
    p_status: upstream?.status ?? 0,
    p_retry_after_seconds: retryAfterSeconds(upstream?.headers.get("retry-after") ?? null),
  });

  let contact: ReturnType<typeof parseClinicorpPatientContact> = null;
  if (upstream?.ok && !rateError && reserved === true && Number(upstream.headers.get("content-length") ?? 0) <= 65536) {
    try {
      const body = await upstream.text();
      if (body.length <= 65536) contact = parseClinicorpPatientContact(JSON.parse(body), job.clinicorp_patient_id);
    } catch {
      // An invalid response is retried; it never becomes a contact.
    }
  }
  const { data: saved, error: saveError } = await admin.rpc("finish_clinicorp_reminder_contact", {
    p_patient_unit_id: job.patient_unit_id,
    p_lease_token: job.lease_token,
    p_full_name: contact?.fullName ?? null,
    p_phone: contact?.phone ?? null,
    p_retry: contact === null,
  });
  if (saveError || saved !== true) return "unavailable";
  return contact ? (contact.phone ? "verified" : "no_contact") : "retry";
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false }, 405);
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ ok: false }, 503);
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const { data: secret, error } = await admin.from("system_secrets").select("secret")
    .eq("key", "clinicorp_auto_sync_key").maybeSingle();
  if (error || !await validCronKey(req.headers.get("x-lyvra-cron-key") ?? "", secret?.secret ?? "")) {
    return json({ ok: false }, 401);
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false }, 400);
  const patientUnitId = body.patient_unit_id ?? null;
  const unit = body.unit_code ?? null;
  if (Object.keys(body).some((field) => field !== "patient_unit_id" && field !== "unit_code") ||
    (patientUnitId === null) !== (unit === null) ||
    (patientUnitId !== null && (!Number.isSafeInteger(patientUnitId) || patientUnitId <= 0 || !units.includes(unit)))) {
    return json({ ok: false }, 400);
  }
  const targetUnits = unit === null ? units : [unit as Unit];
  const results = await Promise.all(targetUnits.map(async (code) => ({
    unit: code, status: await checkUnit(admin, code, patientUnitId).catch(() => "unavailable"),
  })));
  return json({ results });
});
