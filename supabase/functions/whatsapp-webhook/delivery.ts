const deliveryStates = ["sent", "delivered", "read", "failed"] as const;
const callbackIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Row = Record<string, unknown>;

export function object(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}

export function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(object) : [];
}

export function metaAccountId(value: unknown) {
  return typeof value === "string" && /^\d{6,30}$/.test(value) ? value : null;
}

export function metaMessageId(value: unknown) {
  return typeof value === "string" && /^wamid\.[A-Za-z0-9_+=/.-]{1,500}$/.test(value) ? value : null;
}

export async function verifyMetaSignature(
  secret: string,
  rawBody: ArrayBuffer,
  header: string | null,
) {
  if (!secret || !header || !/^sha256=[a-f0-9]{64}$/i.test(header)) return false;
  const digest = new Uint8Array(32);
  for (let index = 0; index < digest.length; index++) {
    digest[index] = Number.parseInt(header.slice(7 + index * 2, 9 + index * 2), 16);
  }
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, digest, rawBody);
}

export function deliveryUpdate(status: Row, receivedAt: string) {
  const messageId = metaMessageId(status.id);
  const state = deliveryStates.find(candidate => candidate === status.status);
  if (!messageId || !state) return null;

  const rawTime = status.timestamp;
  const timestamp = typeof rawTime === "string" && /^\d{1,11}$/.test(rawTime) ? Number(rawTime) * 1000 : NaN;
  const receivedTime = Date.parse(receivedAt);
  const occurredAt = Number.isFinite(timestamp) && timestamp > 0 && timestamp <= receivedTime + 300_000
    ? new Date(timestamp).toISOString()
    : receivedAt;
  const callback = status.biz_opaque_callback_data;
  const callbackId = typeof callback === "string" && callbackIdPattern.test(callback) ? callback : null;
  const error = rows(status.errors)[0];
  const rawCode = error?.code;
  const cleanCode = (typeof rawCode === "number" || typeof rawCode === "string") ? String(rawCode) : "";
  const errorCode = state === "failed" && /^\d{1,12}$/.test(cleanCode) ? cleanCode : null;

  return { messageId, state, occurredAt, callbackId, errorCode };
}
