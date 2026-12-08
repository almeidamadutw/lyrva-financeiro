import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { runInternalTest } from "./operation.ts";
import { centralSupportEnabled } from "../_shared/hub-support.ts";
import { mayUseLyvraSession } from "../_shared/lyvra-hub-access.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ORIGINS = new Set(["https://lyvrafinanceiro.com.br", "https://www.lyvrafinanceiro.com.br", "https://lyvra-financeiro.vercel.app"]);
const UNITS = new Set(["sorocaba", "salto_de_pirapora"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function respond(origin: string, payload: unknown, status = 200) {
  const headers = new Headers({
    "Cache-Control": "no-store", Vary: "Origin",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  });
  if (ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return Response.json(payload, { status, headers });
}

Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return respond(origin, { ok: true }, ORIGINS.has(origin) ? 200 : 403);
  if (centralSupportEnabled()) return respond(origin, { error: "Gerencie integrações na Central de Suporte do CEO Club Hub." }, 403);
  if (request.method !== "POST") return respond(origin, {}, 405);
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return respond(origin, {}, 401);
  if (!SUPABASE_URL || !SERVICE_ROLE) return respond(origin, {}, 503);
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth.user) return respond(origin, {}, 401);
  if (!await mayUseLyvraSession(token)) return respond(origin, {}, 401);
  const { data: profile } = await admin.from("profiles").select("role,is_active")
    .eq("user_id", auth.user.id).maybeSingle();
  if (!profile?.is_active || !["suporte", "ceo", "gestora"].includes(profile.role)) return respond(origin, {}, 403);
  const input = await request.json().catch(() => null);
  const action = input?.action;
  const unit = input?.unit_code;
  const requestId = input?.request_id;
  if (!UNITS.has(unit) || (action !== "status" && action !== "send") ||
    (action === "send" && (typeof requestId !== "string" || !UUID.test(requestId)))) return respond(origin, {}, 400);

  if (profile.role === "gestora") {
    const { data: scopedUnit } = await admin.from("units").select("id").eq("code", unit).eq("is_active", true).maybeSingle();
    if (!scopedUnit) return respond(origin, {}, 403);
    const { data: membership } = await admin.from("profile_units").select("unit_id")
      .eq("user_id", auth.user.id).eq("unit_id", scopedUnit.id).maybeSingle();
    if (!membership) return respond(origin, {}, 403);
  }
  return respond(origin, await runInternalTest(admin, auth.user.id, unit, action, requestId));
});
