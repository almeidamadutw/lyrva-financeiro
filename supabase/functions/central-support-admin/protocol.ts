const encoder = new TextEncoder();
const maxBodySize = 32768;
const actions = [
  "accounts.list", "integrations.list", "account.create", "account.update",
  "account.code", "integration.update", "integration.check",
] as const;

export type Action = typeof actions[number];

export type Authorization = {
  action: Action;
  unit: "sorocaba" | "salto";
  actorId: string;
  ticketId: string | null;
  operationId: string;
  data: Record<string, unknown>;
};

export class BridgeError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BridgeError(400, "Dados inválidos.");
  }
  return value as Record<string, unknown>;
}

async function boundedBody(request: Request) {
  if (!request.body || Number(request.headers.get("content-length") ?? 0) > maxBodySize) {
    throw new BridgeError(413, "Solicitação excede o limite de tamanho.");
  }
  const reader = request.body.getReader();
  const buffer = new Uint8Array(maxBodySize);
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBodySize) {
      await reader.cancel();
      throw new BridgeError(413, "Solicitação excede o limite de tamanho.");
    }
    buffer.set(value, total);
    total += value.byteLength;
  }
  return buffer.subarray(0, total);
}

export function isQuery(action: Action) {
  return action === "accounts.list" || action === "integrations.list";
}

export async function authorize(request: Request, secret: string, now = Date.now()) {
  if (request.method !== "POST") throw new BridgeError(405, "Método não permitido.");
  if (secret.length < 32) throw new BridgeError(503, "Administração central indisponível.");
  const ts = request.headers.get("x-ceo-support-timestamp") ?? "";
  const signature = request.headers.get("x-ceo-support-signature") ?? "";
  if (!/^\d{10}$/.test(ts) || !/^[a-f0-9]{64}$/i.test(signature) ||
    Math.abs(Math.floor(now / 1000) - Number(ts)) > 60) {
    throw new BridgeError(401, "Assinatura inválida ou expirada.");
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
    throw new BridgeError(415, "Formato inválido.");
  }

  const raw = await boundedBody(request);
  const prefix = encoder.encode(ts + ".");
  const signedData = new Uint8Array(prefix.length + raw.byteLength);
  signedData.set(prefix);
  signedData.set(raw, prefix.length);
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), {
    name: "HMAC", hash: "SHA-256",
  }, false, ["verify"]);
  const bytes = Uint8Array.from(signature.match(/../g)!, part => parseInt(part, 16));
  if (!await crypto.subtle.verify("HMAC", key, bytes, signedData)) {
    throw new BridgeError(401, "Assinatura inválida ou expirada.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    throw new BridgeError(400, "JSON inválido.");
  }
  const body = record(parsed);
  if (body.system !== "lyrva" || (body.unit !== "sorocaba" && body.unit !== "salto") ||
    !actions.some(action => action === body.action) || !isUuid(body.actorId) || !isUuid(body.operationId)) {
    throw new BridgeError(400, "Sistema, unidade ou operação inválida.");
  }
  const action = body.action as Action;
  const ticketId = isUuid(body.ticketId) ? body.ticketId : null;
  if (!isQuery(action) && !ticketId) {
    throw new BridgeError(403, "A operação exige um chamado aprovado.");
  }
  return {
    action, unit: body.unit, actorId: body.actorId, operationId: body.operationId,
    ticketId, data: body.data === undefined ? {} : record(body.data),
  } satisfies Authorization;
}
