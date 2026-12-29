import { NextResponse, type NextRequest } from "next/server";
import { callHubBridge, hubPrivateHeaders, storedHubSession } from "@/lib/hub-entry";
import { saltoPosition, sorocabaPosition } from "@/lib/sorocaba-position";

// Both paths are fixed by the server. Never infer the grant or the report
// from client-provided JSON, query parameters, cookies other than the session, etc.
export async function readPayablesPosition(request: NextRequest, unit: "sorocaba" | "salto") {
  const schema = unit === "salto" ? saltoPosition : sorocabaPosition;
  const reply = (body: object, status: number) => NextResponse.json(body, { status, headers: hubPrivateHeaders });
  if (request.headers.get("origin") !== request.nextUrl.origin ||
      request.headers.get("X-Lyvra-Mode") !== "beta") return reply({}, 403);
  try {
    const token = await storedHubSession();
    if (!token) return reply({}, 401);
    // No unit, date, identity or command from the browser reaches the bridge.
    const response = await callHubBridge({ action: unit === "salto" ? "salto-beta" : "sorocaba-beta", token });
    if (!response) return reply({}, 403);
    const parsed = schema.safeParse(response.position);
    return parsed.success ? reply(parsed.data, 200) : reply({}, 503);
  } catch {
    return reply({}, 503);
  }
}
