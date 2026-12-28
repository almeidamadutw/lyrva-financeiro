import { NextResponse, type NextRequest } from "next/server";
import { callHubBridge, hubPrivateHeaders, storedHubSession } from "@/lib/hub-entry";
import { sorocabaPosition } from "@/lib/sorocaba-position";

export async function POST(request: NextRequest) {
  const reply = (body: object, status: number) => NextResponse.json(body, { status, headers: hubPrivateHeaders });
  if (request.headers.get("origin") !== request.nextUrl.origin ||
      request.headers.get("X-Lyvra-Mode") !== "beta") return reply({}, 403);
  try {
    const token = await storedHubSession();
    if (!token) return reply({}, 401);
    // No unit, date, identity or command from the browser reaches the bridge.
    const response = await callHubBridge({ action: "sorocaba-beta", token });
    if (!response) return reply({}, 403);
    const parsed = sorocabaPosition.safeParse(response.position);
    return parsed.success ? reply(parsed.data, 200) : reply({}, 503);
  } catch {
    return reply({}, 503);
  }
}
