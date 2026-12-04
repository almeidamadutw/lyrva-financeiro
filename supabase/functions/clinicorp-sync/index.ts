import { withSupabase } from "npm:@supabase/server@1.5.3";
import { clinicorpSync, type RequestBody } from "./operation.ts";
import { centralSupportEnabled } from "../_shared/hub-support.ts";

type JsonRecord = Record<string, unknown>;
const ALLOWED_ROLES = new Set(["ceo", "suporte"]);

function json(body: JsonRecord, status = 200) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

Deno.serve(withSupabase({
  auth: "user",
  cors: true,
  errors: { detailed: false },
}, async (req, ctx) => {
  if (req.method !== "POST") {
    return json({ ok: false, code: "method_not_allowed", message: "Use uma solicitação POST." }, 405);
  }

  if (centralSupportEnabled()) return json({ ok: false, message: "Gerencie integrações na Central de Suporte do CEO Club Hub." }, 403);

  const userId = ctx.userClaims?.id;
  if (!userId) {
    return json({ ok: false, code: "unauthorized", message: "Sessão inválida." }, 401);
  }

  const { data: profile, error: profileError } = await ctx.supabase
    .from("profiles")
    .select("role, is_active")
    .eq("user_id", userId)
    .maybeSingle()
    .overrideTypes<{ role: string; is_active: boolean }, { merge: false }>();

  if (profileError || !profile?.is_active || !ALLOWED_ROLES.has(profile.role)) {
    return json({ ok: false, code: "forbidden", message: "Este perfil não pode administrar integrações." }, 403);
  }

  let body: RequestBody;
  try {
    body = await req.json() as RequestBody;
  } catch {
    return json({ ok: false, code: "invalid_json", message: "A solicitação não contém JSON válido." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ ok: false, message: "A solicitação não contém JSON válido." }, 400);
  }
  return clinicorpSync(ctx.supabaseAdmin, body, async (unitId) => {
    const { data, error } = await ctx.supabaseAdmin.from("profile_units").select("unit_id")
      .eq("user_id", userId).eq("unit_id", unitId).maybeSingle();
    return !error && Boolean(data);
  });
}));
