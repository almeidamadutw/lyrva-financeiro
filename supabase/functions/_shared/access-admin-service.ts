import type { SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { normalizeUsername, canManage, json, hashKey } from "./access.ts";

type ApportionedUnit = { id: number; code: string; name: string; access_recovery_email: string | null };
type RecoveryProfile = {
  user_id: string;
  email: string;
  role: string;
  is_active: boolean;
  recovery_unit_id: number | null;
  profile_units: { unit_id: number }[];
};

export async function mutateAccess(
  admin: SupabaseClient,
  client: SupabaseClient,
  actorId: string,
  actorRole: string,
  allowedIds: Set<number>,
  units: ApportionedUnit[],
  body: Record<string, unknown>,
  audit?: { actor_id: string; ticket_id: string; operation_id: string },
) {
  const action = body.action;
  const username = normalizeUsername(body.username);
  if (!username || (action !== "invite" && action !== "recover")) return json({ ok: false, message: "Dados do acesso inválidos." }, 400);
  const { data: allowed, error: rateError } = await admin.rpc("consume_access_attempt", { p_key: await hashKey(`admin:${action}:${actorId}:${username}`), p_limit: 3 });
  if (rateError) throw rateError;
  if (!allowed) return json({ ok: false, message: "Aguarde 15 minutos antes de solicitar novamente." }, 429);
  if (action === "recover") {
    const { data: target, error } = await admin.from("profiles").select("user_id,email,role,is_active,recovery_unit_id,profile_units(unit_id)").eq("username", username).maybeSingle<RecoveryProfile>();
    if (error) throw error;
    if (!target?.is_active || !canManage(actorRole, actorId, target, allowedIds, target.profile_units.map(pu => pu.unit_id))) return json({ ok: false, message: "Você não pode recuperar este acesso." }, 403);
    const unitId = target.recovery_unit_id ?? target.profile_units[0]?.unit_id;
    if (audit && !units.some(unit => unit.id === unitId)) return json({ ok: false, message: "Selecione a unidade responsável por recuperar esta conta." }, 403);
    const { error: sendError } = await client.auth.resetPasswordForEmail(target.email);
    if (sendError) return json({ ok: false, message: "Não foi possível enviar o código agora." }, 502);
    const { error: auditError } = await admin.from("access_management_events").insert({ action: "recovery", target_user_id: target.user_id, target_username: username, unit_id: unitId, requested_by: actorId, ...(audit ? { metadata: audit } : {}) });
    return json({ ok: true, message: auditError ? "Código enviado. O registro de auditoria precisa de revisão pelo suporte." : "Código enviado ao e-mail responsável pelo acesso." });
  }
  const role = body.role ?? "membro";
  const requestedOperationalArea = String(body.operationalArea ?? "");
  const operationalArea = role === "membro" ? requestedOperationalArea : "management";
  const fullName = String(body.fullName ?? "").trim();
  const unitCodes = Array.isArray(body.unitCodes) ? [...new Set<string>(body.unitCodes.map(String))] : [];
  const selectedUnits = units.filter(u => unitCodes.includes(u.code));
  const recoveryUnit = selectedUnits.find(u => u.code === body.unitCode);
  if (fullName.length < 2 || fullName.length > 120 || typeof role !== "string" || !["membro", "gestora", "ceo"].includes(role) || username === "suporte" || (actorRole === "gestora" && role !== "membro")) return json({ ok: false, message: "Você não pode criar este tipo de acesso." }, 403);
  if (role === "membro" && !["reminders", "collections", "invoices"].includes(operationalArea)) return json({ ok: false, message: "Escolha a rotina que esta pessoa vai executar no LYVRA." }, 400);
  if (!recoveryUnit?.access_recovery_email || selectedUnits.length !== unitCodes.length || !selectedUnits.length) return json({ ok: false, message: "Escolha as unidades liberadas e uma delas para receber o código." }, 400);
  const email = recoveryUnit.access_recovery_email.replace("@", `+${username}@`);
  const { data: invitation, error: insertError } = await admin.from("staff_invitations").insert({ email, full_name: fullName, role, operational_area: operationalArea, username, recovery_unit_id: recoveryUnit.id, invited_by: actorId, status: "pending", expires_at: new Date(Date.now()+7*86400000).toISOString() }).select("id").single();
  if (insertError || !invitation) return json({ ok: false, message: insertError?.code === "23505" ? "Este usuário já possui um cadastro ou convite. Use a recuperação se já estiver cadastrado." : "Não foi possível preparar o convite." }, 400);
  const { error: assignmentError } = await admin.from("staff_invitation_units").insert(selectedUnits.map(unit => ({ invitation_id: invitation.id, unit_id: unit.id })));
  if (assignmentError) {
    await admin.from("staff_invitations").delete().eq("id", invitation.id).eq("status", "pending");
    throw assignmentError;
  }
  const { data: created, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, { data: { username } });
  if (inviteError || !created.user) {
    // Preserve any created Auth account on ambiguous SMTP errors. Only remove an
    // unconsumed invitation so a transient failure can be retried.
    await admin.from("staff_invitations").delete().eq("id", invitation.id).eq("status", "pending");
    return json({ ok: false, message: "O convite não foi confirmado. Atualize a lista; se o acesso aparecer, use Recuperar senha. Caso contrário, tente cadastrar novamente." }, 502);
  }
  const { error: auditError } = await admin.from("access_management_events").insert({ action: "invite", target_user_id: created.user.id, target_username: username, unit_id: recoveryUnit.id, requested_by: actorId, ...(audit ? { metadata: audit } : {}) });
  return json({ ok: true, message: auditError ? "Convite enviado. O registro de auditoria precisa de revisão pelo suporte." : `Convite enviado à caixa de ${recoveryUnit.name}.` });
}
