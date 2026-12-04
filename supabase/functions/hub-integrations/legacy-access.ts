import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { hashKey, normalizeUsername } from "../_shared/access.ts";

type ScopedUnit = { id: number; code: string; name: string; access_recovery_email: string | null };
type LegacyAction = "account-list" | "account-invite" | "account-recover";
const appUnit = (code: string) => code === "salto_de_pirapora" ? "salto" : code;
const nativeUnit = (code: string) => code === "salto" ? "salto_de_pirapora" : code;
const roles = ["membro", "gestora", "ceo"];
const memberAreas = ["reminders", "collections", "invoices"];

function result(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function legacyAccount(
  admin: SupabaseClient, action: LegacyAction, units: string[],
  actorId: string, input: Record<string, unknown>,
) {
  const { data, error } = await admin.from("units").select("id,code,name,access_recovery_email")
    .eq("is_active", true).in("code", units.map(nativeUnit)).order("name");
  if (error) return result({ error: "Não foi possível consultar as unidades do LYVRA." }, 503);
  const scoped = (data ?? []) as ScopedUnit[];
  if (!scoped.length) return result({ error: "Nenhuma unidade financeira foi autorizada." }, 403);
  if (action === "account-list") {
    const { data: profiles, error: profileError } = await admin.from("profiles")
      .select("user_id,username,full_name,role,operational_area,is_active,recovery_unit_id,profile_units(unit_id)")
      .in("role", roles).order("full_name").limit(500);
    if (profileError) return result({ error: "Não foi possível consultar os cadastros do LYVRA." }, 503);
    const accountUnits = new Map(scoped.map(unit => [unit.id, appUnit(unit.code)]));
    return result({
      units: scoped.map(unit => ({ code: appUnit(unit.code), name: unit.name })),
      profiles: (profiles ?? []).flatMap(profile => {
        const codes = profile.profile_units.map(({ unit_id }: { unit_id: number }) => accountUnits.get(unit_id));
        if (!normalizeUsername(profile.username) || !codes.length || codes.some(code => !code)) return [];
        return [{ id: profile.user_id, username: profile.username, name: profile.full_name, role: profile.role,
          area: profile.operational_area, active: profile.is_active, units: codes, recoveryUnit: accountUnits.get(profile.recovery_unit_id) }];
      }),
    });
  }

  const username = normalizeUsername(input.username);
  const approved = input.approvedUnits;
  if (!username || username === "suporte" || !Array.isArray(approved) || !approved.length ||
      approved.some(code => typeof code !== "string" || !units.includes(code))) {
    return result({ error: "O chamado precisa autorizar a conta e as unidades selecionadas." }, 403);
  }
  const recovery = scoped.find(unit => appUnit(unit.code) === input.recoveryUnit && approved.includes(appUnit(unit.code)));
  if (!recovery) return result({ error: "A unidade de recuperação precisa constar no chamado aprovado." }, 403);

  const { data: allowed, error: rateError } = await admin.rpc("consume_access_attempt", {
    p_key: await hashKey(`hub:${action}:${actorId}:${username}`), p_limit: 3,
  });
  if (rateError) return result({ error: "Não foi possível conferir o limite de solicitações." }, 503);
  if (!allowed) return result({ error: "Aguarde 15 minutos antes de solicitar novamente." }, 429);

  if (action === "account-recover") {
    const { data: target, error: targetError } = await admin.from("profiles")
      .select("email,role,is_active,recovery_unit_id,profile_units(unit_id)").eq("username", username).maybeSingle();
    if (targetError) return result({ error: "Não foi possível conferir a conta." }, 503);
    if (!target?.is_active || !roles.includes(target.role) || recovery.id !== target.recovery_unit_id ||
        !target.profile_units.some(({ unit_id }: { unit_id: number }) => unit_id === recovery.id)) {
      return result({ error: "A conta não está ativa nesta unidade de recuperação." }, 403);
    }
    const origin = Deno.env.get("SUPABASE_URL");
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!origin || !publicKey) return result({ error: "O serviço de recuperação está indisponível." }, 503);
    const client = createClient(origin, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: recoverError } = await client.auth.resetPasswordForEmail(target.email);
    if (recoverError) return result({ error: "O provedor não confirmou o envio do código." }, 502);
    return result({ message: "Código enviado ao e-mail responsável pelo acesso." });
  }

  const role = input.role;
  const fullName = typeof input.fullName === "string" ? input.fullName.trim() : "";
  const selected = input.units;
  if (typeof role !== "string" || !roles.includes(role) || fullName.length < 2 || fullName.length > 120 ||
      !Array.isArray(selected) || new Set(selected).size !== selected.length || !selected.includes(appUnit(recovery.code)) ||
      selected.some(code => typeof code !== "string" || !approved.includes(code))) {
    return result({ error: "Confira o perfil, o nome e as unidades do convite." }, 400);
  }
  const assigned = scoped.filter(unit => selected.includes(appUnit(unit.code)));
  const area = role === "membro" ? input.area : "management";
  if (assigned.length !== selected.length || !recovery.access_recovery_email ||
      typeof area !== "string" || (role === "membro" && !memberAreas.includes(area))) {
    return result({ error: "Confira a rotina financeira e a unidade de recuperação." }, 400);
  }
  const email = recovery.access_recovery_email.replace("@", `+${username}@`);
  const { data: invitation, error: invitePreparationError } = await admin.from("staff_invitations").insert({
    email, full_name: fullName, role, operational_area: area, username,
    recovery_unit_id: recovery.id, status: "pending",
    expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
  }).select("id").single();
  if (!invitation || invitePreparationError) {
    return result({ error: invitePreparationError?.code === "23505"
      ? "Este usuário já possui um acesso ou convite."
      : "Não foi possível preparar o convite." }, invitePreparationError?.code === "23505" ? 409 : 503);
  }
  const { error: unitError } = await admin.from("staff_invitation_units")
    .insert(assigned.map(unit => ({ invitation_id: invitation.id, unit_id: unit.id })));
  if (unitError) {
    await admin.from("staff_invitations").delete().eq("id", invitation.id).eq("status", "pending");
    return result({ error: "Não foi possível atribuir as unidades do convite." }, 503);
  }
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, { data: { username } });
  if (inviteError || !invited.user) {
    await admin.from("staff_invitations").delete().eq("id", invitation.id).eq("status", "pending");
    return result({ error: "O provedor não confirmou o envio. Confira a lista antes de repetir." }, 502);
  }
  return result({ message: `Convite enviado à caixa de ${recovery.name}.` });
}
