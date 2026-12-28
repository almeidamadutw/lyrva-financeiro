import { createRemoteJWKSet, decodeJwt, jwtVerify } from "npm:jose@6.1.3";
import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { claimsMatch, rpcFor } from "./policy.ts";

// The caller must provide both Vercel production identity and the one-use
// capability from the dispatcher. A public Supabase key alone cannot run a job.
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
    status,headers:{"Cache-Control":"private, no-store"},
  });
  if (req.method!=="POST") return reply(null,405);
  if (!await trusted(req.headers.get("Authorization")).catch(()=>false)) return reply(null,403);
  try {
    const input = await req.json();
    const rpc = rpcFor(input);
    if (!rpc) return reply(null,400);
    const client = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{
      auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    });
    const { data,error } = await client.rpc(rpc,input.args);
    if (error) return reply(null,503);
    return reply(data,200);
  } catch {
    return reply(null,503);
  }
});
