import "server-only";
import { getVercelOidcToken } from "@vercel/oidc";
import { cookies } from "next/headers";

import { projectUrl, publishableKey } from "@/lib/supabase/config";
import { opaque, record, sessionCookie } from "../supabase/functions/_shared/lyvra-hub-protocol";

const origin = "https://cc-one-hub.vercel.app";
export const hubWorkspace = origin + "/espaco/";

export function hubAuthorize() {
  return new URL("/api/hub", origin);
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

export async function storedHubSession() {
  const token = (await cookies()).get(sessionCookie)?.value;
  return token && opaque.test(token) ? token : null;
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

export const hubPrivateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
