import "server-only";
import { getVercelOidcToken } from "@vercel/oidc";
import { projectUrl, publishableKey } from "@/lib/supabase/config";
import type { handleSorocabaJob, handleSaltoJob } from "@/lib/sorocaba-worker.mjs";

type WorkerRpc = "claim_sorocaba_xlsx" | "finish_sorocaba_xlsx" | "claim_salto_xlsx" | "finish_salto_xlsx";

async function invoke(name: WorkerRpc, args: object) {
  if (projectUrl !== "https://mzungwfjrhauyirmjvxi.supabase.co") throw new Error("project");
  const bearer = await getVercelOidcToken();
  const response = await fetch(new URL("/functions/v1/sorocaba-xlsx-worker", projectUrl), {
    method: "POST", headers: { Authorization:"Bearer "+bearer, apikey: publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({name,args}), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Object.assign(new Error("unavailable"), { status: response.status });
  return response.json();
}

// Only the fixed route selects a worker. Never use the request body, URL
// or client-supplied headers to choose a clinic, credentials or an RPC.
export async function runPayablesJob(request: Request, handler: typeof handleSorocabaJob | typeof handleSaltoJob) {
  const headers = new Headers({ "Cache-Control":"private, no-store" });
  const status = await handler(request.headers.get("authorization"),invoke,process.env,
    undefined,undefined,(code: string) => headers.set("X-Lyvra-Probe",code));
  return new Response(null,{ status, headers });
}
