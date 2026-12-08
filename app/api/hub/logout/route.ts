import { NextResponse, type NextRequest } from "next/server";
import { callHubBridge, hubCookieOptions, hubPrivateHeaders, storedHubSession } from "@/lib/hub-entry";
import { sessionCookie } from "@/supabase/functions/_shared/lyvra-hub-protocol";

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({}, { status: 403, headers: hubPrivateHeaders });
  }
  const token = await storedHubSession();
  try {
    if (token) await callHubBridge({ action: "close", token });
  } catch { /* The local cookie must still be cleared. */ }
  const response = new NextResponse(null, { status: 204, headers: hubPrivateHeaders });
  response.cookies.set(sessionCookie, "", { ...hubCookieOptions, maxAge: 0 });
  return response;
}
