import "server-only";
import { getVercelOidcToken } from "@vercel/oidc";
import { cookies } from "next/headers";

import { projectUrl, publishableKey } from "@/lib/supabase/config";
import { opaque, record, sessionCookie } from "../supabase/functions/_shared/lyvra-hub-protocol";
import { hubOrigin } from "./hub-support";

export const embeddedFlowCookie = "__Host-lyvra-hub-embedded-flow";
export const embeddedSessionCookie = "__Host-lyvra-hub-embedded-session";
export { hubWorkspace } from "./hub-support";

export function hubAuthorize() {
  return new URL("/api/hub", hubOrigin);
}

export async function hubOnly() {
  if (process.env.LYVRA_HUB_ONLY === "true") return true;
  try {
    const response = await fetch(new URL("/rest/v1/rpc/lyvra_hub_only", projectUrl), {
      headers: { apikey: publishableKey }, cache: "no-store", signal: AbortSignal.timeout(4500),
    });
    if (response.status === 404) return false;
    return !response.ok || (await response.json()) === true;
  } catch {
    return true;
  }
}

export async function readHubSession() {
  const cookieStore = await cookies();
  for (const name of [embeddedSessionCookie, sessionCookie]) {
    const token = cookieStore.get(name)?.value;
    if (token && opaque.test(token)) return { name, token };
  }
  return null;
}

export async function storedHubSession() {
  return (await readHubSession())?.token ?? null;
}

export async function callHubBridge(body: object) {
  const bearer = process.env.HUB_APP_SECRET || await getVercelOidcToken();
  const response = await fetch(new URL("/functions/v1/lyvra-hub-native", projectUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: publishableKey, Authorization: "Bearer " + bearer },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  return response.ok ? record(await response.json()) : null;
}

export const hubCookieOptions = { httpOnly: true, sameSite: "lax", secure: true, path: "/" } as const;

export function setEmbeddedCookie(
  response: Response,
  name: typeof embeddedFlowCookie | typeof embeddedSessionCookie,
  value: string,
  maxAge: number,
) {
  // The Vinext cookie serializer does not preserve the Partitioned attribute.
  response.headers.append("Set-Cookie",
    `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=None; Partitioned`);
}

export const hubPrivateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
