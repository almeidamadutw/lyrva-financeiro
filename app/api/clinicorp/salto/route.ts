import { runPayablesJob } from "@/lib/clinicorp-payables-route";
import { handleSaltoJob } from "@/lib/sorocaba-worker.mjs";

export const runtime = "nodejs";
export const maxDuration = 190;

export async function POST(request: Request) {
  return runPayablesJob(request,handleSaltoJob);
}
