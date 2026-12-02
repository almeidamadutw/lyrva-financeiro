import { createClient } from "@supabase/supabase-js";
import { canManage, corsHeaders, json } from "../_shared/access.ts";
import { mutateAccess } from "../_shared/access-admin-service.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ ok: false, message: "Método não permitido." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const client = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ ok: false, message: "Entre novamente no sistema." }, 401);
    const { data: { user }, error: userError } = await client.auth.getUser(token);
    if (userError || !user) return json({ ok: false, message: "Sessão inválida." }, 401);
    // getUser verifies the JWT; a session lookup also rejects revoked sessions.
    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    const { data: activeSession, error: sessionError } = await admin.rpc("access_session_active", { p_session_id: claims.session_id, p_user_id: user.id });
    if (sessionError || !activeSession) return json({ ok: false, message: "Sua sessão expirou. Entre novamente." }, 401);
    const { data: actor } = await admin.from("profiles").select("role,is_active").eq("user_id", user.id).single();
    if (!actor?.is_active || !["gestora", "ceo", "suporte"].includes(actor.role)) return json({ ok: false, message: "Você não possui permissão para gerenciar acessos." }, 403);
    const { data: actorUnits, error: actorUnitsError } = await admin.from("profile_units").select("unit_id").eq("user_id", user.id);
    if (actorUnitsError) throw actorUnitsError;
    const allowedIds = new Set<number>((actorUnits ?? []).map(row => row.unit_id));
    const { data: allUnits, error: unitsError } = await admin.from("units").select("id,code,name,access_recovery_email,collection_assignee_user_id").eq("is_active", true).order("name");
    if (unitsError) throw unitsError;
    const units = actor.role === "gestora" ? (allUnits ?? []).filter(unit => allowedIds.has(unit.id)) : (allUnits ?? []);
    const body = await request.json();
    const action = body.action ?? "list";
    if (action === "list") {
      const { data: profiles, error } = await admin.from("profiles").select("user_id,username,full_name,role,operational_area,is_active,recovery_unit_id,profile_units(unit_id)").order("full_name");
      if (error) throw error;
      return json({ ok: true, units, profiles: (profiles ?? []).filter(p => canManage(actor.role, user.id, p, allowedIds, p.profile_units.map(pu => pu.unit_id))) });
    }
    if (Deno.env.get("CENTRAL_SUPPORT_ADMIN_ONLY") === "1") return json({ ok: false, message: "Abra o chamado e execute o acesso na Central de Suporte." }, 403);
    return await mutateAccess(admin, client, user.id, actor.role, allowedIds, units, body);
  } catch {
    return json({ ok: false, message: "Não foi possível concluir a operação. Tente novamente em instantes." }, 500);
  }
});
