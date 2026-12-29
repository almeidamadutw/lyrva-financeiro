import "server-only";
import { type NextRequest, NextResponse } from "next/server";
import { callHubBridge, hubPrivateHeaders, storedHubSession } from "@/lib/hub-entry";
import { nativeClaims } from "@/supabase/functions/_shared/lyvra-hub-protocol";
import { invokeNfse } from "@/lib/nfse-bridge";
import { runNfseBeta, nfseAccess, fiscalError } from "@/lib/nfse-worker";

export const runtime="nodejs";
export const maxDuration=100;

export async function POST(request:NextRequest) {
  const reply=(body:object,status:number)=>NextResponse.json(body,{status,headers:hubPrivateHeaders});
  if (request.headers.get("origin")!==request.nextUrl.origin || request.headers.get("X-Lyvra-Mode")!=="beta" ||
    request.headers.get("content-type")?.split(";")[0]!=="application/json") return reply({error:"forbidden"},403);
  if (Number(request.headers.get("content-length"))>370000) return reply({error:"bad_request"},413);
  try {
    const token=await storedHubSession();
    if (!token) return reply({error:"forbidden"},401);
    const verified=await callHubBridge({action:"introspect",token});
    const claims=typeof verified?.accessToken==="string" ? nativeClaims(verified.accessToken) : null;
    if (!claims) return reply({error:"forbidden"},403);
    const user=nfseAccess(token,claims,verified);
    const body=await request.text();
    if (body.length>370000) return reply({error:"bad_request"},413);
    return reply(await runNfseBeta(JSON.parse(body),user,invokeNfse),200);
  } catch (error) {
    const reason=error instanceof SyntaxError?"bad_request":fiscalError(error);
    const status=reason==="forbidden"?403:reason==="unavailable"?503:reason==="busy"?409:reason==="rate_limit"?429:422;
    return reply({error:reason},status);
  }
}
