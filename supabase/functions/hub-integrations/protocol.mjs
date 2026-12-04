const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const requestUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validUnits = ["sorocaba", "salto"];
const actorUnits = new Set([...validUnits, "mentoria", "outra"]);
const actionInputs = {
  status: [],
  "account-list": [],
  "account-invite": ["username", "fullName", "role", "area", "units", "recoveryUnit", "approvedUnits"],
  "account-recover": ["username", "recoveryUnit", "approvedUnits"],
  "clinicorp-validate": ["unit"],
  "clinicorp-preview": ["unit"],
  "clinicorp-sync": ["unit"],
  "clinicorp-history": ["unit"],
  "whatsapp-connect": ["unit", "code", "session"],
  "whatsapp-template": ["unit"],
  "whatsapp-test-status": ["unit"],
  "whatsapp-test-send": ["unit", "requestId"],
};

export function nativeUnit(unit) {
  return unit === "salto" ? "salto_de_pirapora" : "sorocaba";
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseRequest(value) {
  if (!isObject(value) || value.system !== "lyvra" || !Object.hasOwn(actionInputs, value.action) || !isObject(value.input)) {
    return { error: "Operação do LYVRA inválida.", status: 400 };
  }
  const { action, input, actor } = value;
  if (!isObject(actor) || typeof actor.id !== "string" || !uuid.test(actor.id) ||
      typeof actor.subject !== "string" || !uuid.test(actor.subject) || !Array.isArray(actor.units) ||
      actor.units.length > actorUnits.size || actor.units.some(unit => !actorUnits.has(unit))) {
    return { error: "Operador da Central de Suporte inválido.", status: 403 };
  }
  if (Object.keys(input).some(key => !actionInputs[action].includes(key))) {
    return { error: "Dados da operação inválidos.", status: 400 };
  }
  const units = validUnits.filter(unit => actor.units.includes(unit));
  if (!units.length) return { error: "Nenhuma unidade do LYVRA autorizada.", status: 403 };
  if (action === "status" || action.startsWith("account-")) return { action, actor, units, input };
  if (!validUnits.includes(input.unit)) return { error: "Unidade inválida.", status: 400 };
  if (!units.includes(input.unit)) return { error: "Você não tem acesso a esta unidade.", status: 403 };
  if (action.startsWith("whatsapp-test-") && units.length !== validUnits.length) {
    return { error: "O teste interno precisa de acesso a ambas as unidades.", status: 403 };
  }
  if (action === "whatsapp-test-send" && (typeof input.requestId !== "string" || !requestUuid.test(input.requestId))) {
    return { error: "Identificador do teste inválido.", status: 400 };
  }
  if (action === "whatsapp-connect") {
    const { code, session } = input;
    const validId = id => typeof id === "string" && /^\d{6,30}$/.test(id);
    if (typeof code !== "string" || code.length < 8 || code.length > 2048 || !isObject(session) ||
        session.event !== "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" || !validId(session.waba_id) ||
        (session.phone_number_id !== undefined && !validId(session.phone_number_id)) ||
        Object.keys(session).some(key => !["event", "waba_id", "phone_number_id"].includes(key))) {
      return { error: "Resposta de coexistência da Meta inválida.", status: 400 };
    }
  }
  return { action, actor, units, input };
}
