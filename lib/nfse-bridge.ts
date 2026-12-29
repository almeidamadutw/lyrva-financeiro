import "server-only";
import { getVercelOidcToken } from "@vercel/oidc";
import { projectUrl, publishableKey } from "./supabase/config";
import type { InvokeNfse } from "./nfse-worker";

export const invokeNfse: InvokeNfse = async (action, input) => {
  if (projectUrl !== "https://mzungwfjrhauyirmjvxi.supabase.co") throw Error("unavailable");
  const bearer = await getVercelOidcToken();
  const response = await fetch(new URL("/functions/v1/nfse-sorocaba",projectUrl), {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { Authorization:"Bearer "+bearer, apikey:publishableKey, "Content-Type":"application/json" },
    body: JSON.stringify({action,input}),
  });
  if (!response.ok) throw Error(response.status===403 ? "forbidden" : "unavailable");
  return response.json();
};
