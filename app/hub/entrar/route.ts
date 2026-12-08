import { NextResponse } from "next/server";
import { hubAuthorize, hubCookieOptions, hubPrivateHeaders } from "@/lib/hub-entry";
import { app, challenge, flowCookie, flowSeconds, flowValue } from "@/supabase/functions/_shared/lyvra-hub-protocol";

export function GET() {
  const url = hubAuthorize();
  const state = flowValue();
  const verifier = flowValue();
  url.search = new URLSearchParams({ action: "authorize", app, state, challenge: challenge(verifier) }).toString();

  const response = NextResponse.redirect(url, { status: 303, headers: hubPrivateHeaders });
  response.cookies.set(flowCookie, JSON.stringify({ state, verifier, expiresAt: Date.now() + flowSeconds * 1000 }), {
    ...hubCookieOptions, maxAge: flowSeconds,
  });
  return response;
}
