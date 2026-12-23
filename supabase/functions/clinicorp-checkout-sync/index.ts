import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { approvedEstimates, retrySeconds } from "./estimates.mjs";
import { procedureProduction } from "./production.mjs";

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const prefixes = { sorocaba: "CLINICORP_SOROCABA", salto_de_pirapora: "CLINICORP_SALTO" };
const units = Object.keys(prefixes) as (keyof typeof prefixes)[];
type Window = { unit: number; token: string; business: string; start: string; end: string };

Deno.serve(async req => {
  if (req.method !== "POST") return reply({ok: false}, 405);
  const cron = req.headers.get("x-lyvra-cron-key");
  const documentKey = req.headers.get("x-nezva-checkout-key");
  if ((!cron && !documentKey) || (cron && documentKey)) return reply({ok: false}, 401);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {auth: {persistSession: false, autoRefreshToken: false}});

  // This separate, write-only channel can never start an estimates query or return a patient's data.
  if (documentKey) {
    if (!/^[a-f0-9]{64}$/.test(documentKey) || Number(req.headers.get("content-length")) > 100000)
      return reply({ok: false}, 403);
    const body = await req.json().catch(() => null);
    if (!Array.isArray(body?.contracts) || !body.contracts.length || body.contracts.length > 250)
      return reply({ok: false}, 400);
    const {error} = await admin.rpc("receive_checkout_contracts", {p_key: documentKey, p_rows: body.contracts});
    return error ? reply({ok: false}, error.code === "42501" ? 403 : 503) : reply({ok: true});
  }

  const {data: secret} = await admin.from("system_secrets").select("secret").eq("key","clinicorp_auto_sync_key").maybeSingle();
  if (!secret?.secret || cron !== secret.secret) return reply({ok: false}, 401);
  const results = await Promise.all(units.map(async code => {
    const {data, error} = await admin.rpc("claim_checkout_window", {p_unit_code: code});
    const job = data as Window | null;
    if (error || !job) return {code, ok: !error, status: error ? "claim" : "idle"};
    let retry = 600, step = "config";
    const commit = (rows: unknown[] | null) => admin.rpc("apply_checkout_window", {
      p_token: job.token, p_start: job.start, p_rows: rows, p_retry: retry,
    });
    try {
      const {data: connection} = await admin.from("integration_connections").select("non_secret_config")
        .eq("provider", "clinicorp").eq("status", "connected").eq("unit_id", job.unit).single();
      const subscriber = String(connection?.non_secret_config?.subscriber_id ?? "").trim();
      const username = Deno.env.get(prefixes[code]+"_USERNAME")?.trim();
      const token = Deno.env.get(prefixes[code]+"_TOKEN")?.trim();
      if (!username || !token || !subscriber || !job.business) throw new Error();
      step = "source";
      const url = new URL("https://api.clinicorp.com/rest/v1/estimates/list");
      url.search = new URLSearchParams({subscriber_id: subscriber, clinic_id: job.business,
        from: job.start, to: job.end, status: "APPROVED"}).toString();
      const res = await fetch(url, {headers: {accept: "application/json", authorization: "Basic "+btoa(username+":"+token)},
        signal: AbortSignal.timeout(20000), redirect: "error"});
      if (res.status !== 200) {
        step = "HTTP "+res.status;
        retry = retrySeconds(res.headers.get("retry-after"));
        throw new Error();
      }
      step = "shape";
      if (res.headers.get("link")?.includes('rel="next"')) throw new Error();
      const payload = await res.text();
      if (payload.length > 12000000) throw new Error();
      const estimates = JSON.parse(payload);
      const rows = approvedEstimates(estimates, job).map((row: Record<string, unknown>, index: number) => ({
        ...row, production: procedureProduction(estimates[index]),
      }));
      step = "database";
      const result = await commit(rows);
      if (result.error || result.data !== rows.length) {
        step += " "+(result.error?.code ?? "count");
        throw new Error();
      }
      return {code, ok: true, period: job.start, count: rows.length};
    } catch {
      await commit(null);
      return {code, ok: false, status: step, period: job.start};
    }
  }));
  return reply({results}, results.every(row => row.ok) ? 200 : 503);
});
