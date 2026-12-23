import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Buffer } from "node:buffer";
import { financeArea } from "./finance-role.ts";

export const app = "lyvra";
export const flowCookie = "__Host-lyvra-hub-flow";
export const sessionCookie = "__Host-lyvra-hub-session";
export const flowSeconds = 600;
export const opaque = /^[A-Za-z0-9_-]{43}$/;
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const roles = new Set(["membro", "gestora", "ceo", "suporte"]);

type Provision = { kind: "new"; area?: string };
export type HubIdentity = {
  user: { id: string; displayName: string; isSupport: boolean };
  grant: { app: typeof app; subject: string; role: string; units: string[]; provision: Provision | null };
  expiresAt: number;
};

export function flowValue() {
  return randomBytes(32).toString("base64url");
}

export function challenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function identity(value: unknown): HubIdentity | null {
  const input = record(value);
  const user = record(input?.user);
  const grant = record(input?.grant);
  const provision = record(grant?.provision);
  const expiresAt = typeof input?.expiresAt === "string" ? Date.parse(input.expiresAt) : NaN;
  if (!user || typeof user.id !== "string" || !uuid.test(user.id) ||
      typeof user.displayName !== "string" || !user.displayName.trim() || user.displayName.length > 120 ||
      !grant || grant.app !== app || typeof grant.subject !== "string" || !uuid.test(grant.subject) ||
      typeof grant.role !== "string" || !roles.has(grant.role) ||
      !Array.isArray(grant.units) || !grant.units.length || grant.units.length > 100 ||
      !grant.units.every(unit => typeof unit === "string" && unit.trim().length > 0 && unit.length <= 100) ||
      !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  if (grant.provision != null && (!provision || provision.kind !== "new" ||
      (grant.role === "membro" ? !financeArea(provision.area) : provision.area != null))) return null;
  return {
    user: { id: user.id, displayName: user.displayName.trim(), isSupport: user.isSupport === true },
    grant: { app, subject: grant.subject, role: grant.role, units: [...new Set<string>(grant.units)].sort(), provision: provision as Provision | null },
    expiresAt,
  };
}

export function flowFrom(value: unknown, state: string | null) {
  const flow = record(value);
  if (!flow || typeof flow.state !== "string" || !opaque.test(flow.state) || flow.state !== state ||
      typeof flow.verifier !== "string" || !opaque.test(flow.verifier) ||
      typeof flow.expiresAt !== "number" || flow.expiresAt <= Date.now()) return null;
  return { verifier: flow.verifier };
}

export function nativeClaims(token: string) {
  try {
    const claims = record(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()));
    return claims && typeof claims.sub === "string" && uuid.test(claims.sub) &&
      typeof claims.session_id === "string" && uuid.test(claims.session_id) &&
      typeof claims.exp === "number" && claims.exp * 1000 > Date.now()
      ? { subject: claims.sub, sessionId: claims.session_id, expiresAt: claims.exp * 1000 } : null;
  } catch {
    return null;
  }
}

function encryptionKey(secret: string) {
  if (secret.length < 32) throw new Error("Chave de acesso inválida.");
  return createHash("sha256").update("lyvra/native-session/").update(secret).digest();
}

export function seal(value: string, secret: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), nonce);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function unseal(value: string, secret: string) {
  if (value.length > 4800 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(secret), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
