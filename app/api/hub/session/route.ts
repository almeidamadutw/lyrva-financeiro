import { NextResponse, type NextRequest } from "next/server";
import { callHubBridge, hubPrivateHeaders, storedHubSession } from "@/lib/hub-entry";
import { nativeClaims } from "@/supabase/functions/_shared/lyvra-hub-protocol";

export async function POST(request: NextRequest) {
  const reply = (body: object, status: number) => NextResponse.json(body, { status, headers: hubPrivateHeaders });
  if (request.headers.get("origin") !== request.nextUrl.origin) return reply({}, 403);

  const token = await storedHubSession();
  if (!token) return reply({}, 401);
  try {
    const session = await callHubBridge({ action: "introspect", token });
    const accessToken = session?.accessToken;
    const claims = typeof accessToken === "string" ? nativeClaims(accessToken) : null;
    if (claims && claims.subject === session?.subject) {
      const isSupport = session.isSupport === true;
      if (request.headers.get("X-Lyvra-Mode") === "beta") {
        // Only the verified Hub role enables preview. Never issue a real data token to this workspace.
        return isSupport ? reply({ beta: true }, 200) : reply({}, 403);
      }
      return reply({ accessToken, subject: claims.subject, expiresAt: claims.expiresAt, isSupport }, 200);
    }
  } catch {
    return reply({}, 503);
  }
  return reply({}, 401);
}
