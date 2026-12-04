import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { clinicorpSync, type RequestBody } from "../clinicorp-sync/operation.ts";
import { clinicorpBootstrap } from "../clinicorp-bootstrap/operation.ts";
import { whatsappSignup } from "../whatsapp-embedded-signup/operation.ts";
import { checkTemplate } from "../whatsapp-reminder-template-check/operation.ts";
import { runInternalTest } from "../whatsapp-reminder-internal-test/operation.ts";
import { legacyAccount } from "./legacy-access.ts";
import { nativeUnit, parseRequest } from "./protocol.mjs";

const textEncoder = new TextEncoder();
const allowScopedUnit = async () => true;
const dateForClinic = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function sha256(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", textEncoder.encode(value)));
}

async function authenticate(admin: SupabaseClient, supplied: string) {
  const received = await sha256(supplied);
  const secret = Deno.env.get("HUB_INTEGRATIONS_SECRET")?.trim();
  if (secret) {
    if (secret.length < 32) return false;
    const expected = await sha256(secret);
    return received.reduce((result, byte, index) => result | (byte ^ expected[index]), 0) === 0;
  }
  const tokenHash = Array.from(received, byte => byte.toString(16).padStart(2, "0")).join("");
  const { data, error } = await admin.rpc("verify_hub_integration_bridge", { p_token_hash: tokenHash });
  return !error && data === true;
}

async function legacyResponse(response: Response, error: string) {
  const result = await response.json();
  if (!response.ok || result.ok === false) {
    return json({ error: response.status >= 500 ? error : result.message ?? error }, response.ok ? 422 : response.status);
  }
  return json(result);
}

async function currentStatus(admin: SupabaseClient, units: string[]) {
  const state = await Promise.all(units.map(async unit => {
    const code = nativeUnit(unit);
    const [clinicorp, whatsapp] = await Promise.all([
      clinicorpSync(admin, { action: "status", unitCode: code }, allowScopedUnit),
      whatsappSignup(admin, { action: "status", unit_code: code }, allowScopedUnit),
    ]);
    const [clinicorpState, whatsappState] = await Promise.all([clinicorp.json(), whatsapp.json()]);
    if (clinicorpState.connection?.lastError) {
      clinicorpState.connection.lastError = "A última operação precisa de revisão técnica.";
    }
    if (whatsappState.requiredSetup) {
      whatsappState.requiredSetup = "A configuração protegida da Meta está pendente.";
    }
    return { unit, clinicorp: clinicorpState, whatsapp: whatsappState };
  }));
  return json({ units: state, internalTestAllowed: units.length === 2 });
}

async function clinicorpHistory(admin: SupabaseClient, code: ReturnType<typeof nativeUnit>) {
  const { data: unit, error: unitError } = await admin.from("units").select("id")
    .eq("code", code).eq("is_active", true).maybeSingle();
  if (unitError || !unit) return json({ error: "Unidade indisponível." }, 404);
  const { data: connection, error: connectionError } = await admin.from("integration_connections").select("id")
    .eq("unit_id", unit.id).eq("provider", "clinicorp").maybeSingle();
  if (connectionError) return json({ error: "Histórico do Clinicorp indisponível." }, 502);
  if (!connection) return json({ runs: [] });
  const { data, error } = await admin.from("sync_runs")
    .select("id,entity_type,status,started_at,completed_at,processed_count,created_count,updated_count,skipped_count,error_count")
    .eq("connection_id", connection.id).eq("unit_id", unit.id)
    .order("started_at", { ascending: false }).order("id", { ascending: false }).limit(20);
  if (error) return json({ error: "Histórico do Clinicorp indisponível." }, 502);
  return json({ runs: data ?? [] });
}

function recentWindow() {
  const to = dateForClinic.format(new Date());
  const start = new Date(`${to}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 6);
  return { from: start.toISOString().slice(0, 10), to };
}

async function clinicorpUpdate(admin: SupabaseClient, unitCode: RequestBody["unitCode"], actor: string) {
  const historical = await clinicorpBootstrap(admin, { unitCode }, allowScopedUnit, actor);
  if (!historical.ok) return legacyResponse(historical, "A conciliação histórica do Clinicorp não foi concluída.");
  if (!(await historical.clone().json()).alreadyComplete) {
    return legacyResponse(historical, "A conciliação histórica do Clinicorp não foi concluída.");
  }
  const recent = await clinicorpSync(admin, { action: "sync_existing_payments", unitCode, ...recentWindow() }, allowScopedUnit, actor);
  return legacyResponse(recent, "As baixas do Clinicorp não foram sincronizadas.");
}

async function clinicorpPreview(admin: SupabaseClient, unitCode: RequestBody["unitCode"], actor: string) {
  const response = await clinicorpSync(admin, { action: "preview_payments", unitCode, ...recentWindow() }, allowScopedUnit, actor);
  if (!response.ok) return legacyResponse(response, "A leitura do Clinicorp não foi concluída.");
  const { preview } = await response.json();
  return json({ preview: {
    posted: { totalRows: preview.posted.totalRows, uniquePatients: preview.posted.uniquePatients },
    received: { totalRows: preview.received.totalRows, uniquePatients: preview.received.uniquePatients, totalAmount: preview.received.totalAmount },
  } });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Use uma solicitação POST." }, 405);
  const bearer = request.headers.get("Authorization")?.match(/^Bearer ([!-~]{32,512})$/)?.[1];
  if (!bearer) return json({ error: "Credencial da Central inválida." }, 401);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Servidor de integração indisponível." }, 503);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    if (!await authenticate(admin, bearer)) return json({ error: "Credencial da Central inválida." }, 401);
    const raw = await request.text();
    if (raw.length > 8192) return json({ error: "Solicitação muito grande." }, 413);
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { return json({ error: "Solicitação inválida." }, 400); }
    const parsed = parseRequest(payload);
    if (parsed.status !== undefined) return json({ error: parsed.error }, parsed.status);
    const { action, units, actor, input } = parsed;
    if (action === "status") return await currentStatus(admin, units);
    if (action === "account-list" || action === "account-invite" || action === "account-recover") {
      return await legacyAccount(admin, action, units, actor.id, input);
    }

    const unitCode = nativeUnit(input.unit);
    if (["clinicorp-validate", "clinicorp-preview", "clinicorp-sync", "whatsapp-connect", "whatsapp-test-send"].includes(action)) {
      console.info(JSON.stringify({ event: "hub_lyvra_integration", action, unit: input.unit, actor: actor.id }));
    }
    switch (action) {
      case "clinicorp-history":
        return await clinicorpHistory(admin, unitCode);
      case "clinicorp-validate":
        return await legacyResponse(await clinicorpSync(admin, { action: "discover", unitCode }, allowScopedUnit), "O Clinicorp não confirmou a conexão.");
      case "clinicorp-preview":
        return await clinicorpPreview(admin, unitCode, actor.id);
      case "clinicorp-sync":
        return await clinicorpUpdate(admin, unitCode, actor.id);
      case "whatsapp-connect":
        return await legacyResponse(await whatsappSignup(admin, {
          action: "complete", unit_code: unitCode, code: input.code, session: input.session,
        }, allowScopedUnit), "A Meta não concluiu a conexão.");
      case "whatsapp-template":
        return json({ state: await checkTemplate(admin, unitCode) });
      case "whatsapp-test-status":
        return json(await runInternalTest(admin, actor.id, unitCode, "status"));
      case "whatsapp-test-send":
        return json(await runInternalTest(admin, actor.id, unitCode, "send", input.requestId));
      default:
        return json({ error: "Operação do LYVRA inválida." }, 400);
    }
  } catch {
    return json({ error: "A integração do LYVRA não concluiu a solicitação." }, 502);
  }
});
