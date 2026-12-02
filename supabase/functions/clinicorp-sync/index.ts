import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "npm:@supabase/server@1.5.3";

import { CLINICORP_SECRET_NAMES } from "./clinicorp.mjs";
import { clinicorpJson as json, performClinicorpAction, type RequestBody } from "../_shared/clinicorp-service.ts";

const ALLOWED_ROLES = new Set(["ceo", "suporte"]);

Deno.serve(withSupabase({
  auth: "user",
  cors: true,
  errors: { detailed: false },
}, async (req, ctx) => {
  if (req.method !== "POST") {
    return json({ ok: false, code: "method_not_allowed", message: "Use uma solicitação POST." }, 405);
  }

  const userId = ctx.userClaims?.id;
  if (!userId) {
    return json({ ok: false, code: "unauthorized", message: "Sessão inválida." }, 401);
  }

  const { data: profile, error: profileError } = await ctx.supabase
    .from("profiles")
    .select("role, is_active")
    .eq("user_id", userId)
    .maybeSingle();

  if (profileError || !profile?.is_active || !ALLOWED_ROLES.has(profile.role)) {
    return json({ ok: false, code: "forbidden", message: "Este perfil não pode administrar integrações." }, 403);
  }

  let body: RequestBody;
  try {
    body = await req.json() as RequestBody;
  } catch {
    return json({ ok: false, code: "invalid_json", message: "A solicitação não contém JSON válido." }, 400);
  }

  const action = body.action;
  const unitCode = body.unitCode;
  if (!action || !["status", "discover", "preview_payments", "sync_existing_payments"].includes(action)) {
    return json({ ok: false, code: "invalid_action", message: "Ação de integração inválida." }, 400);
  }
  if (!unitCode || !(unitCode in CLINICORP_SECRET_NAMES)) {
    return json({ ok: false, code: "invalid_unit", message: "Unidade inválida." }, 400);
  }

  const { data: unit, error: unitError } = await ctx.supabaseAdmin
    .from("units")
    .select("id, code, name, clinicorp_business_id, is_active")
    .eq("code", unitCode)
    .eq("is_active", true)
    .maybeSingle();

  if (unitError || !unit) {
    return json({ ok: false, code: "unit_not_found", message: "A unidade não foi encontrada." }, 404);
  }

  const { data: membership, error: membershipError } = await ctx.supabaseAdmin
    .from("profile_units")
    .select("unit_id")
    .eq("user_id", userId)
    .eq("unit_id", unit.id)
    .maybeSingle();

  if (membershipError || !membership) {
    return json({ ok: false, code: "unit_forbidden", message: "Seu perfil não tem acesso a esta unidade." }, 403);
  }

  if (action === "discover" && Deno.env.get("CENTRAL_SUPPORT_ADMIN_ONLY") === "1") {
    return json({ ok: false, message: "Valide a conexão pela Central de Suporte." }, 403);
  }
  return await performClinicorpAction(ctx.supabaseAdmin, unit, unitCode, action, body);
}));
