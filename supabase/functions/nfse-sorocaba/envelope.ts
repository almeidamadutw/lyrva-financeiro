import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { Buffer } from "node:buffer";

// Vault stores an authenticated ciphertext. Even the decrypted Vault view and
// database statements do not contain the certificate or password in the clear.
function key(secret: string) {
  if (secret.length < 32) throw Error("key");
  return createHmac("sha256",secret).update("lyvra/nfse/sorocaba/credential/v1").digest();
}

export function wrapCredential(value: unknown, secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",key(secret),iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64url");
}

export function unwrapCredential(value: string, secret: string) {
  if (value.length > 500000 || !/^[A-Za-z0-9_-]+$/.test(value)) throw Error("credential");
  const data = Buffer.from(value,"base64url");
  const cipher = createDecipheriv("aes-256-gcm",key(secret),data.subarray(0,12));
  cipher.setAuthTag(data.subarray(12,28));
  const plain = Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]);
  try { return JSON.parse(plain.toString("utf8")); }
  finally { plain.fill(0); }
}
