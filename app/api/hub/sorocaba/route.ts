import type { NextRequest } from "next/server";
import { readPayablesPosition } from "@/lib/hub-payables";

export function POST(request: NextRequest) {
  return readPayablesPosition(request, "sorocaba");
}
