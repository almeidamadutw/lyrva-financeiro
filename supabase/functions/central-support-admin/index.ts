import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { normalizeUsername } from "../_shared/access.ts";
import { mutateAccess } from "../_shared/access-admin-service.ts";
import { clinicorpCredentialsConfigured, performClinicorpAction, visibleClinicorpSubscriber, type UnitCode } from "../_shared/clinicorp-service.ts";
import { completeWhatsAppOnboarding, whatsappOnboardingReady } from "../_shared/whatsapp-onboarding-service.ts";
import { checkTemplate } from "../_shared/whatsapp-template-service.ts";
import { authorize, BridgeError, isQuery, isUuid, record, type Authorization } from "./protocol.ts";

const roleOptions = [
  { value: "membro", label: "Membro" },
  { value: "gestora", label: "Gestora" },
  { value: "ceo", label: "CEO" },
];
const operationalAreas = [
  { value: "reminders", label: "Lembretes no vencimento" },
  { value: "collections", label: "Régua de cobrança" },
  { value: "invoices", label: "Notas fiscais" },
];
const accountCapabilities = ["account.create", "account.update", "account.code"];
const integrationCapabilities = ["integration.update", "integration.check"];
const statuses: Record<string, string> = {
  connected: "Conectado", pending: "Pendente", paused: "Pausado", error: "Falha", disconnected: "Desconectado",
  pending_internal_test: "Aguardando teste interno",
};
const templateErrors: Record<string, string> = {
  pending: "O modelo ainda está em análise na Meta.",
  rejected: "O modelo foi reprovado pela Meta.",
  inactive: "O modelo está inativo na Meta.",
  missing: "O modelo não foi encontrado na conta da unidade.",
  not_configured: "Informe o modelo de lembrete desta unidade.",
  different_content: "O modelo precisa corresponder ao lembrete no vencimento do LYVRA.",
  credentials_missing: "Conecte primeiro o WhatsApp Business desta unidade.",
  unavailable: "Não foi possível consultar o modelo na Meta.",
};

type Unit = {
  id: number;
  code: UnitCode;
  name: string;
  clinicorp_business_id: string | null;
  access_recovery_email: string | null;
};

type Account = {
  user_id: string; username: string | null; full_name: string; role: string;
  operational_area: string; is_active: boolean;
};

type Connection = { provider: string; status: string; non_secret_config: unknown };

function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function str(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function optionalRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function successful(message: string) {
  return json({ ok: true, data: { message } });
}

async function readBridgeScope(admin: SupabaseClient, authorization: Authorization, localActorId: string) {
  const code: UnitCode = authorization.unit === "salto" ? "salto_de_pirapora" : "sorocaba";
  const [{ data: profile, error: profileError }, { data: unit, error: unitError }] = await Promise.all([
    admin.from("profiles").select("role,is_active").eq("user_id", localActorId).maybeSingle(),
    admin.from("units").select("id,code,name,clinicorp_business_id,access_recovery_email")
      .eq("code", code).eq("is_active", true).maybeSingle<Unit>(),
  ]);
  if (profileError || unitError) throw new BridgeError(503, "Não foi possível conferir a unidade e o suporte local.");
  if (profile?.role !== "suporte" || !profile.is_active) throw new BridgeError(403, "O suporte local não está autorizado.");
  if (!unit) throw new BridgeError(404, "Unidade não encontrada.");
  const { data: membership, error } = await admin.from("profile_units").select("unit_id")
    .eq("user_id", localActorId).eq("unit_id", unit.id).maybeSingle();
  if (error) throw new BridgeError(503, "Não foi possível conferir o vínculo do suporte.");
  if (!membership) throw new BridgeError(403, "O suporte local não possui acesso a esta unidade.");
  return unit;
}

async function listAccounts(admin: SupabaseClient, authorization: Authorization, unit: Unit) {
  const { data, error } = await admin.from("profiles").select(
    "user_id,username,full_name,role,operational_area,is_active,profile_units!inner(unit_id)",
  ).eq("profile_units.unit_id", unit.id).neq("role", "suporte").order("full_name").limit(1000)
    .overrideTypes<Account[], { merge: false }>();
  if (error) throw new BridgeError(503, "Não foi possível consultar as contas.");
  return json({
    ok: true,
    accountLoginLabel: "Usuário do LYVRA",
    accountCodeKinds: [{ value: "recovery", label: "Enviar recuperação por e-mail" }],
    roles: roleOptions,
    capabilities: accountCapabilities,
    accountFields: [{
      key: "operationalArea", label: "Rotina da pessoa", type: "select",
      options: operationalAreas, roles: ["membro"], required: true,
    }],
    accounts: (data ?? []).map(profile => ({
      id: profile.user_id,
      name: profile.full_name,
      email: profile.username ? profile.username + "@lyvrafinanceiro" : "",
      unit: authorization.unit,
      role: profile.role,
      status: profile.is_active ? "active" : "inactive",
      fields: { operationalArea: profile.operational_area },
    })),
  });
}

async function listIntegrations(admin: SupabaseClient, unit: Unit) {
  const { data, error } = await admin.from("integration_connections").select("provider,status,non_secret_config")
    .eq("unit_id", unit.id).in("provider", ["clinicorp", "whatsapp", "nfse"])
    .overrideTypes<Connection[], { merge: false }>();
  if (error) throw new BridgeError(503, "Não foi possível consultar as integrações.");
  const clinicorp = data?.find(connection => connection.provider === "clinicorp");
  const clinicorpConfig = optionalRecord(clinicorp?.non_secret_config);
  const whatsapp = data?.find(connection => connection.provider === "whatsapp");
  const whatsappConfig = optionalRecord(whatsapp?.non_secret_config);
  const onboarding = {
    provider: "meta", appId: "1609781340894846", configId: "986805407042470", graphVersion: "v25.0",
  };
  const onboardingStatus = str(whatsappConfig.onboarding_status);
  const nfse = data?.find(connection => connection.provider === "nfse");
  return json({
    ok: true,
    capabilities: integrationCapabilities,
    integrations: [{
      id: "clinicorp", name: "Clinicorp",
      status: clinicorpCredentialsConfigured(unit.code)
        ? statuses[clinicorp?.status ?? ""] ?? "Pendente" : "Aguardando credenciais do Clinicorp",
      actions: integrationCapabilities,
      fields: [
        { key: "subscriberId", label: "ID do assinante", value: visibleClinicorpSubscriber(unit.code, clinicorpConfig.subscriber_id) },
        { key: "businessId", label: "ID da clínica", value: str(clinicorpConfig.business_id ?? unit.clinicorp_business_id) },
      ],
    }, {
      id: "whatsapp", name: "WhatsApp Business dos lembretes",
      status: statuses[onboardingStatus] ?? statuses[whatsapp?.status ?? ""] ?? "Pendente",
      actions: integrationCapabilities,
      onboarding: whatsappOnboardingReady ? onboarding : undefined,
      fields: [{ key: "templateName", label: "Modelo do lembrete no vencimento", value: str(whatsappConfig.template_boleto_d1) }],
    }, ...(nfse ? [{
      id: "nfse", name: "Notas fiscais (NFS-e)", status: statuses[nfse.status] ?? "Pendente", actions: [],
    }] : [])],
  });
}

async function accountAction(
  admin: SupabaseClient, client: SupabaseClient, operation: Authorization, unit: Unit, localActorId: string,
) {
  const { action, data } = operation;
  const audit = { actor_id: operation.actorId, ticket_id: operation.ticketId!, operation_id: operation.operationId };
  const units = [unit];
  const allowedIds = new Set([unit.id]);
  const fields = optionalRecord(data.fields);
  if (action === "account.create") {
    if (data.status !== undefined && data.status !== "active") {
      throw new BridgeError(400, "O convite cria um acesso ativo. Selecione Ativo.");
    }
    const response = await mutateAccess(admin, client, localActorId, "suporte", allowedIds, units, {
      action: "invite", fullName: str(data.name), username: data.email, role: data.role,
      operationalArea: fields.operationalArea, unitCode: unit.code, unitCodes: [unit.code],
    }, audit);
    return legacyResult(response, "Convite enviado à caixa da unidade.");
  }

  const profileId = data.id;
  if (!isUuid(profileId)) throw new BridgeError(400, "Selecione uma conta.");
  const { data: profile, error } = await admin.from("profiles")
    .select("username,role,operational_area,profile_units!inner(unit_id)")
    .eq("user_id", profileId).eq("profile_units.unit_id", unit.id).neq("role", "suporte").maybeSingle();
  if (error) throw new BridgeError(503, "Não foi possível conferir a conta.");
  if (!profile) throw new BridgeError(404, "Conta não encontrada nesta unidade.");

  if (action === "account.code") {
    if (data.identityConfirmed !== true) throw new BridgeError(400, "Confirme a identidade antes de enviar a recuperação.");
    if (data.kind !== undefined && data.kind !== "recovery") throw new BridgeError(400, "Operação de código inválida.");
    const response = await mutateAccess(admin, client, localActorId, "suporte", allowedIds, units, {
      action: "recover", username: profile.username,
    }, audit);
    return legacyResult(response, "Código de recuperação enviado ao e-mail responsável.");
  }

  if (data.email !== undefined && normalizeUsername(data.email) !== (profile.username ?? "")) {
    throw new BridgeError(409, "O usuário de entrada está vinculado à caixa do convite.");
  }
  const role = str(data.role);
  const area = role === "membro" ? str(fields.operationalArea) || (
    profile.role === "membro" ? profile.operational_area : ""
  ) : "management";
  const result = await admin.rpc("central_support_update_account", {
    p_operation_id: operation.operationId, p_lyvra_support_id: localActorId, p_profile_id: profileId,
    p_name: str(data.name), p_role: role, p_operational_area: area, p_status: str(data.status),
  });
  if (result.error || result.data !== true) {
    const code = result.error?.code;
    if (code === "P0001") throw new BridgeError(409, result.error?.message ?? "A alteração precisa de revisão.");
    if (code === "P0002") throw new BridgeError(404, "Conta não encontrada nesta unidade.");
    if (code === "42501") throw new BridgeError(403, "Sem autorização para a conta.");
    if (code === "22023") throw new BridgeError(400, "Confira os dados da conta.");
    throw new BridgeError(503, "Não foi possível registrar a alteração da conta.");
  }
  return successful("Acesso atualizado no LYVRA.");
}

async function legacyResult(response: Response, message: string) {
  if (response.ok) {
    const payload = optionalRecord(await response.json().catch(() => null));
    return successful(str(payload.message) || message);
  }
  if (response.status >= 500) throw new BridgeError(502, "O serviço não confirmou o resultado da operação.");
  const payload = optionalRecord(await response.json().catch(() => null));
  throw new BridgeError(response.status, str(payload.message) || "Confira os dados da operação.");
}

async function integrationAction(admin: SupabaseClient, operation: Authorization, unit: Unit) {
  const { action, data } = operation;
  const values = data.values === undefined ? {} : record(data.values);
  if (data.id === "clinicorp") {
    const subscriberId = str(values.subscriberId);
    const businessId = str(values.businessId);
    if ([subscriberId, businessId].some(id => id && !/^[\w.-]{1,120}$/.test(id))) {
      throw new BridgeError(400, "Confira os identificadores do Clinicorp.");
    }
    const response = await performClinicorpAction(admin, unit, unit.code, "discover", {
      subscriberId: subscriberId || undefined, businessId: businessId || undefined,
    }, true);
    return legacyResult(response, "Conexão Clinicorp validada para a unidade.");
  }
  if (data.id !== "whatsapp") throw new BridgeError(404, "Integração indisponível para alteração.");

  if (action === "integration.update" && values.authorizationCode !== undefined) {
    if (values.phoneId !== undefined && values.phoneId !== "" && !/^\d{6,30}$/.test(str(values.phoneId))) {
      throw new BridgeError(400, "Resposta da Meta incompleta.");
    }
    const response = await completeWhatsAppOnboarding(admin, unit, {
      code: values.authorizationCode,
      session: { event: values.signupEvent, waba_id: values.wabaId, phone_number_id: values.phoneId || undefined },
    }, (body, status) => json(optionalRecord(body), status));
    return legacyResult(response, "Número conectado. Aguardando validação interna.");
  }

  const proposedName = str(values.templateName);
  if (action === "integration.update" && !/^[a-z0-9_]{1,512}$/.test(proposedName)) {
    throw new BridgeError(400, "Informe o nome do modelo aprovado pela Meta.");
  }
  const { data: connection, error } = await admin.from("integration_connections").select("non_secret_config")
    .eq("unit_id", unit.id).eq("provider", "whatsapp").maybeSingle();
  if (error) throw new BridgeError(503, "Não foi possível conferir o vínculo do WhatsApp.");
  const config = optionalRecord(connection?.non_secret_config);
  const state = await checkTemplate(admin, unit.code, action === "integration.update" ? proposedName : undefined);
  if (state !== "approved") {
    throw new BridgeError(state === "unavailable" ? 502 : 409, templateErrors[state] ?? "Não foi possível validar o modelo.");
  }
  if (action === "integration.update") {
    const { data: saved, error: saveError } = await admin.rpc("central_support_set_whatsapp_template", {
      p_unit_id: unit.id, p_template: proposedName, p_waba_id: str(config.waba_id), p_phone_id: str(config.phone_number_id),
    });
    if (saveError) throw new BridgeError(503, "Não foi possível salvar o modelo.");
    if (!saved) throw new BridgeError(409, "O vínculo mudou durante a conferência. Abra a integração novamente.");
  }
  return successful(action === "integration.update" ? "Modelo aprovado associado à unidade." : "Modelo confirmado na Meta.");
}

Deno.serve(async request => {
  try {
    const operation = await authorize(request, Deno.env.get("CENTRAL_SUPPORT_BRIDGE_SECRET") ?? "");
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
    const localActorId = Deno.env.get("CENTRAL_SUPPORT_BRIDGE_ACTOR_ID");
    if (!url || !serviceKey || !publicKey || !isUuid(localActorId)) {
      throw new BridgeError(503, "Administração central indisponível.");
    }
    const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
    const admin = createClient(url, serviceKey, { auth });
    const unit = await readBridgeScope(admin, operation, localActorId);
    if (operation.action === "accounts.list") return await listAccounts(admin, operation, unit);
    if (operation.action === "integrations.list") return await listIntegrations(admin, unit);
    if (isQuery(operation.action) || !operation.ticketId) throw new BridgeError(403, "Operação sem chamado.");

    const { error: claimError } = await admin.from("central_support_operations").insert({
      operation_id: operation.operationId, central_actor_id: operation.actorId, central_ticket_id: operation.ticketId,
      unit_id: unit.id, action: operation.action,
    });
    if (claimError?.code === "23505") throw new BridgeError(409, "Esta operação já foi recebida pelo LYVRA.");
    if (claimError) throw new BridgeError(503, "Não foi possível reservar a operação.");

    let response: Response;
    try {
      response = operation.action.startsWith("account.")
        ? await accountAction(admin, createClient(url, publicKey, { auth }), operation, unit, localActorId)
        : await integrationAction(admin, operation, unit);
    } catch (error) {
      if (!(error instanceof BridgeError) || error.status >= 500) throw error;
      response = json({ error: error.message }, error.status);
    }
    const { error: finishError } = await admin.from("central_support_operations").update({
      state: response.ok ? "completed" : "failed", finished_at: new Date().toISOString(),
    }).eq("operation_id", operation.operationId).eq("state", "running");
    if (finishError) throw new BridgeError(503, "O LYVRA não confirmou o registro da operação.");
    return response;
  } catch (error) {
    if (error instanceof BridgeError) return json({ error: error.message }, error.status);
    return json({ error: "O LYVRA não confirmou a operação." }, 503);
  }
});
