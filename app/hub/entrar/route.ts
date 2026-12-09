import { NextResponse, type NextRequest } from "next/server";
import { embeddedFlowCookie, hubAuthorize, hubCookieOptions, hubPrivateHeaders, setEmbeddedCookie } from "@/lib/hub-entry";
import { hubFrameAncestors, hubOrigin } from "@/lib/hub-support";
import { app, challenge, flowCookie, flowSeconds, flowValue } from "@/supabase/functions/_shared/lyvra-hub-protocol";

export function GET(request: NextRequest) {
  const embedded = request.nextUrl.searchParams.get("embed") === "1";
  const state = flowValue();
  const verifier = flowValue();
  const verifierChallenge = challenge(verifier);
  const flow = JSON.stringify({ state, verifier, expiresAt: Date.now() + flowSeconds * 1000 });

  if (embedded) {
    const nonce = flowValue();
    const message = JSON.stringify({ type: "ceo-club-hub:authorize", state, challenge: verifierChallenge });
    const response = new NextResponse(
      `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Abrindo LYVRA</title><script nonce="${nonce}">if(window.parent!==window){window.parent.postMessage(${message},${JSON.stringify(hubOrigin)});}</script></html>`,
      {
        headers: {
          ...hubPrivateHeaders,
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; ${hubFrameAncestors}`,
        },
      },
    );
    setEmbeddedCookie(response, embeddedFlowCookie, flow, flowSeconds);
    return response;
  }

  const url = hubAuthorize();
  url.search = new URLSearchParams({ action: "authorize", app, state, challenge: verifierChallenge }).toString();
  const response = NextResponse.redirect(url, { status: 303, headers: hubPrivateHeaders });
  response.cookies.set(flowCookie, flow, { ...hubCookieOptions, maxAge: flowSeconds });
  return response;
}
