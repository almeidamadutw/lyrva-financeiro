import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { ALLOWED_ORIGINS, send, whatsappSignup } from "./operation.ts";
import { centralSupportEnabled } from "../_shared/hub-support.ts";
import { mayUseLyvraSession } from "../_shared/lyvra-hub-access.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return send({ ok: true }, ALLOWED_ORIGINS.has(origin) ? 200 : 403, origin);
  if (req.method !== "POST" || !ALLOWED_ORIGINS.has(origin)) return send({ ok: false, message: "Origem não autorizada." }, 403, origin);
  if (centralSupportEnabled()) return send({ ok: false, message: "Gerencie integrações na Central de Suporte do CEO Club Hub." }, 403, origin);
  if (!SUPABASE_URL || !SERVICE_ROLE) return send({ ok: false, message: "Servidor indisponível." }, 503, origin);
  const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!bearer) return send({ ok: false, message: "Entre no LYRVA." }, 401, origin);
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: auth, error: authErr } = await admin.auth.getUser(bearer);
  if (authErr || !auth.user) return send({ ok: false, message: "Sessão inválida." }, 401, origin);
  if (!await mayUseLyvraSession(bearer)) return send({ ok: false, message: "Entre pelo CEO Club Hub." }, 401, origin);
  const { data: profile } = await admin.from("profiles").select("role,is_active").eq("user_id", auth.user.id).maybeSingle();
  if (!profile?.is_active || !["suporte", "ceo", "gestora"].includes(profile.role))
    return send({ ok: false, message: "Somente suporte ou gestão pode conectar WhatsApp." }, 403, origin);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return send({ ok: false, message: "Dados inválidos." }, 400, origin); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return send({ ok: false, message: "Dados inválidos." }, 400, origin);
  return whatsappSignup(admin, body, async (unitId) => {
    if (profile.role !== "gestora") return true;
    const { data, error } = await admin.from("profile_units").select("unit_id")
      .eq("user_id", auth.user.id).eq("unit_id", unitId).maybeSingle();
    return !error && Boolean(data);
  }, origin);
});
