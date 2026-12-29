import "server-only";
import { getVercelOidcToken } from "@vercel/oidc";
import { projectUrl, publishableKey } from "@/lib/supabase/config";
import { handleSorocabaJob } from "@/lib/sorocaba-worker.mjs";

export const runtime = "nodejs";
export const maxDuration = 190;

async function invoke(name: "claim_sorocaba_xlsx" | "finish_sorocaba_xlsx", args: object) {
  if (projectUrl !== "https://mzungwfjrhauyirmjvxi.supabase.co") throw new Error("project");
  const bearer = await getVercelOidcToken();
  const response = await fetch(new URL("/functions/v1/sorocaba-xlsx-worker", projectUrl), {
    method: "POST", headers: { Authorization:"Bearer "+bearer, apikey: publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({name,args}), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Object.assign(new Error("unavailable"), { status: response.status });
  return response.json();
}

export async function POST(request: Request) {
  const headers = new Headers({ "Cache-Control":"private, no-store" });
  const status = await handleSorocabaJob(request.headers.get("authorization"),invoke,process.env,
    undefined,undefined,(code: string) => headers.set("X-Lyvra-Probe",code));
  return new Response(null,{ status, headers });
}
