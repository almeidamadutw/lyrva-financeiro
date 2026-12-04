import { isHubNativeSession } from "../_shared/hub-session.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { classifyTemplate } from "./template.ts";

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

function decode(value: string) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function openToken(key: string, cipher: string, iv: string) {
  const secret = await crypto.subtle.importKey("raw", decode(key), "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(iv) }, secret, decode(cipher));
  return new TextDecoder().decode(plaintext);
}

async function checkTemplate(admin: SupabaseClient, unitCode: string) {
  const { data: credentials, error } = await admin.rpc("get_whatsapp_reminder_template_credentials", { p_unit_code: unitCode });
  if (error) return "unavailable";
  const key = Deno.env.get("META_TOKEN_ENCRYPTION_KEY");
  if (!key || !credentials) return "credentials_missing";
  const { template_name: name, template_language: language } = credentials;
  if (typeof name !== "string" || !name || typeof language !== "string" || !language) return "not_configured";

  try {
    if (!/^\d{6,30}$/.test(credentials.waba_id)) return "credentials_missing";
    const token = await openToken(key, credentials.token_cipher, credentials.token_iv);
    const url = new URL(`https://graph.facebook.com/v25.0/${credentials.waba_id}/message_templates`);
    url.searchParams.set("name", name);
    url.searchParams.set("language", language);
    url.searchParams.set("fields", "name,language,status,parameter_format,components");
    url.searchParams.set("limit", "100");
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
    });
    if (!response.ok) return "unavailable";
    const payload = await response.json();
    if (!Array.isArray(payload?.data) || payload.paging?.next) return "unavailable";
    return classifyTemplate(payload.data, name, language);
  } catch {
    return "unavailable";
  }
}

Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return respond(origin, { ok: true }, ALLOWED_ORIGINS.has(origin) ? 200 : 403);
  if (request.method !== "POST") return respond(origin, {}, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE) return respond(origin, {}, 503);
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer) return respond(origin, {}, 401);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: auth, error: authError } = await admin.auth.getUser(bearer);
  if (authError || !auth.user || !await isHubNativeSession(bearer)) return respond(origin, {}, 401);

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
