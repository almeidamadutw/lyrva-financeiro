import { NextResponse, type NextRequest } from "next/server";
import { callHubBridge, embeddedFlowCookie, embeddedSessionCookie, hubCookieOptions, hubPrivateHeaders, setEmbeddedCookie } from "@/lib/hub-entry";
import { flowCookie, flowFrom, opaque, sessionCookie } from "@/supabase/functions/_shared/lyvra-hub-protocol";

export async function GET(request: NextRequest) {
  const embedded = request.nextUrl.searchParams.get("embed") === "1";
  let session: { token: string; maxAge: number } | null = null;
  const cookie = request.cookies.get(embedded ? embeddedFlowCookie : flowCookie)?.value;
  try {
    const flow = cookie && cookie.length <= 250 ? flowFrom(JSON.parse(cookie), request.nextUrl.searchParams.get("state")) : null;
    const code = request.nextUrl.searchParams.get("code");
    if (flow && code && opaque.test(code)) {
      const result = await callHubBridge({ action: "exchange", code, verifier: flow.verifier });
      if (typeof result?.token === "string" && opaque.test(result.token) && typeof result.expiresAt === "number") {
        const maxAge = Math.floor((result.expiresAt - Date.now()) / 1000);
        if (maxAge > 0) session = { token: result.token, maxAge };
      }
    }
  } catch { /* Failed exchanges return the fixed access error page. */ }

  const response = NextResponse.redirect(new URL(session ? "/painel" : "/hub/indisponivel", request.url), {
    status: 303, headers: hubPrivateHeaders,
  });
  if (embedded) {
    setEmbeddedCookie(response, embeddedFlowCookie, "", 0);
    if (session) setEmbeddedCookie(response, embeddedSessionCookie, session.token, session.maxAge);
  } else {
    response.cookies.set(flowCookie, "", { ...hubCookieOptions, maxAge: 0 });
    if (session) response.cookies.set(sessionCookie, session.token, { ...hubCookieOptions, maxAge: session.maxAge });
  }
  return response;
}
