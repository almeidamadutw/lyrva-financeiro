import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { completeWhatsAppOnboarding, whatsappOnboardingReady } from "../_shared/whatsapp-onboarding-service.ts";

// Only management users can start onboarding. Never return a Meta token to the browser.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ALLOWED_ORIGINS = new Set([
  "https://lyvrafinanceiro.com.br",
  "https://www.lyvrafinanceiro.com.br",
  "https://lyvra-financeiro.vercel.app",
]);

function send(value: unknown, status = 200, origin = "") {
  const headers = new Headers({
    "content-type": "application/json", "cache-control": "no-store",
    "vary": "Origin", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
  });
  if (ALLOWED_ORIGINS.has(origin)) headers.set("access-control-allow-origin", origin);
  return new Response(JSON.stringify(value), { status, headers });
}
Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return send({ ok: true }, ALLOWED_ORIGINS.has(origin) ? 200 : 403, origin);
  if (req.method !== "POST" || !ALLOWED_ORIGINS.has(origin)) return send({ ok: false, message: "Origem não autorizada." }, 403, origin);
  if (!SUPABASE_URL || !SERVICE_ROLE) return send({ ok: false, message: "Servidor indisponível." }, 503, origin);
  const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!bearer) return send({ ok: false, message: "Entre no LYRVA." }, 401, origin);
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: auth, error: authErr } = await admin.auth.getUser(bearer);
  if (authErr || !auth.user) return send({ ok: false, message: "Sessão inválida." }, 401, origin);
  const { data: profile } = await admin.from("profiles").select("role,is_active").eq("user_id", auth.user.id).maybeSingle();
  if (!profile?.is_active || !["suporte", "ceo", "gestora"].includes(profile.role))
    return send({ ok: false, message: "Somente suporte ou gestão pode conectar WhatsApp." }, 403, origin);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return send({ ok: false, message: "Dados inválidos." }, 400, origin); }
  if (body.action !== "status" && body.action !== "complete") return send({ ok: false, message: "Ação inválida." }, 400, origin);
  const code = body.unit_code;
  if (code !== "sorocaba" && code !== "salto_de_pirapora") return send({ ok: false, message: "Unidade inválida." }, 400, origin);
  const { data: unit } = await admin.from("units").select("id,name").eq("code", code).eq("is_active", true).maybeSingle();
  if (!unit) return send({ ok: false, message: "Unidade não encontrada." }, 404, origin);
  if (profile.role !== "suporte" && profile.role !== "ceo") {
    const { data: membership } = await admin.from("profile_units").select("unit_id")
      .eq("user_id", auth.user.id).eq("unit_id", unit.id).maybeSingle();
    if (!membership) return send({ ok: false, message: "Sem permissão nesta unidade." }, 403, origin);
  }

  const ready = whatsappOnboardingReady;
  if (body.action === "status") {
    const { data: connection } = await admin.from("integration_connections")
      .select("status,non_secret_config").eq("unit_id", unit.id).eq("provider", "whatsapp").maybeSingle();
    const config = connection?.non_secret_config ?? {};
    return send({
      ok: true,
      ready, status: connection?.status ?? "not_configured",
      phoneConfigured: Boolean(config.phone_number_id),
      phoneDisplay: config.phone_display || null,
      onboardingStatus: config.onboarding_status || null,
      requiredSetup: ready ? null : "Configure META_APP_SECRET e META_TOKEN_ENCRYPTION_KEY nos segredos das Edge Functions do Supabase.",
    }, 200, origin);
  }
  if (Deno.env.get("CENTRAL_SUPPORT_ADMIN_ONLY") === "1") {
    return send({ ok: false, message: "Conecte o WhatsApp pela Central de Suporte." }, 403, origin);
  }
  return await completeWhatsAppOnboarding(admin, unit, body, send, origin);
});
