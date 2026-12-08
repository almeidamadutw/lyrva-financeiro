import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { checkTemplate } from "./operation.ts";
import { centralSupportEnabled } from "../_shared/hub-support.ts";
import { mayUseLyvraSession } from "../_shared/lyvra-hub-access.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ALLOWED_ORIGINS = new Set([
  "https://lyvrafinanceiro.com.br",
  "https://www.lyvrafinanceiro.com.br",
  "https://lyvra-financeiro.vercel.app",
]);

function respond(origin: string, body: unknown, status = 200) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  });
  if (ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return Response.json(body, { status, headers });
}

Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return respond(origin, { ok: true }, ALLOWED_ORIGINS.has(origin) ? 200 : 403);
  if (centralSupportEnabled()) return respond(origin, { error: "Gerencie integrações na Central de Suporte do CEO Club Hub." }, 403);
  if (request.method !== "POST") return respond(origin, {}, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE) return respond(origin, {}, 503);
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer) return respond(origin, {}, 401);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: auth, error: authError } = await admin.auth.getUser(bearer);
  if (authError || !auth.user) return respond(origin, {}, 401);
  if (!await mayUseLyvraSession(bearer)) return respond(origin, {}, 401);

  const { data: profile } = await admin.from("profiles").select("role,is_active").eq("user_id", auth.user.id).maybeSingle();
  if (!profile?.is_active || !["suporte", "ceo", "gestora"].includes(profile.role)) return respond(origin, {}, 403);

  const body = await request.json().catch(() => null);
  const unitCode = body?.unit_code;
  if (unitCode !== "sorocaba" && unitCode !== "salto_de_pirapora") return respond(origin, {}, 400);

  if (profile.role === "gestora") {
    const { data: unit } = await admin.from("units").select("id").eq("code", unitCode).eq("is_active", true).maybeSingle();
    if (!unit) return respond(origin, {}, 403);
    const { data: membership } = await admin.from("profile_units").select("unit_id")
      .eq("user_id", auth.user.id).eq("unit_id", unit.id).maybeSingle();
    if (!membership) return respond(origin, {}, 403);
  }

  const state = await checkTemplate(admin, unitCode);
  return respond(origin, { state });
});
