import "server-only";
import { invokeNfse } from "@/lib/nfse-bridge";
import { runNfseJob, fiscalError } from "@/lib/nfse-worker";

export const runtime="nodejs";
export const maxDuration=80;

export async function POST(request:Request) {
  let status=204;
  try {
    await runNfseJob(request.headers.get("authorization"),invokeNfse);
  } catch(error) {
    status=fiscalError(error)==="forbidden"?403:503;
  }
  return new Response(null,{status,headers:{"Cache-Control":"private, no-store"}});
}
