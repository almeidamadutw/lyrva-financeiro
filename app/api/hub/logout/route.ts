import { NextResponse, type NextRequest } from "next/server";
import { callHubBridge, embeddedSessionCookie, hubCookieOptions, hubPrivateHeaders, readHubSession, setEmbeddedCookie } from "@/lib/hub-entry";
import { sessionCookie } from "@/supabase/functions/_shared/lyvra-hub-protocol";

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({}, { status: 403, headers: hubPrivateHeaders });
  }
  const session = await readHubSession();
  try {
    if (session) await callHubBridge({ action: "close", token: session.token });
  } catch { /* The local cookie must still be cleared. */ }
  const response = new NextResponse(null, { status: 204, headers: hubPrivateHeaders });
  if (session?.name === embeddedSessionCookie) {
    setEmbeddedCookie(response, embeddedSessionCookie, "", 0);
  } else {
    response.cookies.set(sessionCookie, "", { ...hubCookieOptions, maxAge: 0 });
  }
  return response;
}
