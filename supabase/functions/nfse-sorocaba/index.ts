import { createRemoteJWKSet, decodeJwt, jwtVerify } from "npm:jose@6.1.3";
import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { wrapCredential, unwrapCredential } from "./envelope.ts";

// Only the LYVRA production workload. A beta user or dispatch ticket is also required by the database.
export function claimsMatch(claims: Record<string,unknown>) {
  return claims.owner_id==="team_VmkAxaV7wnh3QQRCAv0lmQ8m" && claims.owner==="cczone" &&
    claims.project==="lyvra-financeiro" && claims.environment==="production" &&
    typeof claims.project_id==="string" && claims.project_id.startsWith("prj_");
}


const providers = new Map<string,ReturnType<typeof createRemoteJWKSet>>();
const issuers = new Set(["https://oidc.vercel.com/cczone","https://oidc.vercel.com"]);
async function trusted(header: string | null) {
  if (!header?.startsWith("Bearer ") || header.length>8192) return false;
  const jwt = header.slice(7);
  // Unverified data is used only to choose between two fixed issuers.
  const issuer = decodeJwt(jwt).iss;
  if (!issuer || !issuers.has(issuer)) return false;
  let keys = providers.get(issuer);
  if (!keys) {
    const discovery = await fetch(issuer+"/.well-known/openid-configuration", {
      redirect:"error",signal:AbortSignal.timeout(3500),
    });
    if (!discovery.ok) return false;
    const metadata = await discovery.json();
    const url = new URL(metadata.jwks_uri);
    if (metadata.issuer!==issuer || url.origin!=="https://oidc.vercel.com" || url.username || url.password) return false;
    keys = createRemoteJWKSet(url, {timeoutDuration:3500});
    providers.set(issuer,keys);
  }
  const {payload} = await jwtVerify(jwt,keys,{
    issuer, audience:"https://vercel.com/cczone", algorithms:["RS256"],
    subject:"owner:cczone:project:lyvra-financeiro:environment:production",
    requiredClaims:["exp","iat"], clockTolerance:5,
  });
  return claimsMatch(payload);
}

Deno.serve(async (req: Request) => {
  const reply = (body: unknown, status: number) => Response.json(body,{
    status, headers:{"Cache-Control":"private, no-store"},
  });
  if (req.method!=="POST") return reply(null,405);
  if (!await trusted(req.headers.get("Authorization")).catch(()=>false)) return reply(null,403);
  try {
    const {action, input} = await req.json();
    if (!["read","reserve","disconnect","claim","finish"].includes(action) ||
        !input || typeof input!=="object" || Array.isArray(input) || "sealed" in input) return reply(null,400);
    const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    if ("credential" in input) {
      if (action!=="finish" || !input.session || !input.batch) return reply(null,400);
      input.sealed=wrapCredential(input.credential,secret);
      delete input.credential;
    }
    const client = createClient(Deno.env.get("SUPABASE_URL")!,secret,{
      auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    });
    const {data,error} = await client.rpc("nfse_sorocaba_beta",{p_action:action,p_input:input});
    if (error || !data) return reply(null,error?.code==="42501"?403:503);
    if (action==="claim") {
      data.credential=unwrapCredential(data.sealed,secret);
      delete data.sealed;
    }
    return reply(data,200);
  } catch {
    // Never serialize underlying exceptions or request/response bodies into logs.
    return reply(null,503);
  }
});
