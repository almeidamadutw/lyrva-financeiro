import { createHash } from "node:crypto";
import { z } from "zod";
import { parseNfseBatch } from "./nfse-parser.ts";
import { requestAdn, validateAdnCertificate } from "./nfse-adn.ts";
import { nfsePfxLimit, nfsePosition } from "./nfse-beta.ts";

export type InvokeNfse = (action:"read"|"reserve"|"disconnect"|"claim"|"finish", input:object) => Promise<unknown>;
type Access = {subject:string; session:string; token:string};
const hex = z.string().regex(/^[a-f0-9]{64}$/);
const credential = z.object({
  pfx:z.string().min(4).max(4*Math.ceil(nfsePfxLimit/3)).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  passphrase:z.string().min(1).max(1024).refine(s=>!s.includes("\0")),
}).strict();
const command = z.discriminatedUnion("action",[
  z.object({action:z.literal("read"),month:z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).optional(),
    offset:z.number().int().min(0).max(1000000).multipleOf(50).optional()}).strict(),
  z.object({action:z.literal("disconnect")}).strict(),
  credential.extend({action:z.literal("connect"),consent:z.literal(true)}).strict(),
]);
const assignment = z.object({ticket:hex,cnpj:z.string().regex(/^\d{14}$/),nsu:z.number().int().safe().nonnegative()});
const result = z.object({ok:z.literal(true)}).strict();
const errors = new Set(["bad_request","certificate","denied","rate_limit","unavailable","invalid_response","busy","forbidden"]);
export function fiscalError(error:unknown) {
  return error instanceof Error && errors.has(error.message) ? error.message : "unavailable";
}

export function nfseAccess(token:string, identity:{subject:string;sessionId:string}, verified:Record<string,unknown>|null):Access {
  if (verified?.isSupport!==true || verified.subject!==identity.subject) throw Error("forbidden");
  return {subject:identity.subject,session:identity.sessionId,token:createHash("sha256").update(token).digest("hex")};
}

type Source = {request:typeof requestAdn; validate:typeof validateAdnCertificate};
const provider: Source = {request:requestAdn,validate:validateAdnCertificate};
type Cert = z.infer<typeof credential>;

async function collect(invoke:InvokeNfse, job:z.infer<typeof assignment>, cert:Cert, source:Source, user?:Access) {
  const pfx=Buffer.from(cert.pfx,"base64");
  const lease={...user,ticket:job.ticket};
  let changes;
  try {
    if (pfx.length>nfsePfxLimit || pfx.toString("base64")!==cert.pfx) throw Error("certificate");
    const id={pfx,passphrase:cert.passphrase};
    const expiresAt=source.validate(id);
    const response=await source.request({...id,cnpj:job.cnpj,nsu:job.nsu});
    const batch=parseNfseBatch(response,job.nsu,job.cnpj);
    changes={...lease,batch,...(user?{credential:cert,expiresAt}:{})};
  } catch (error) {
    const reason=error instanceof Error && error.message==="invalid_batch"?"invalid_response":fiscalError(error);
    await invoke("finish",{...lease,error:reason}).catch(()=>null);
    throw Error(reason);
  } finally {
    pfx.fill(0);
  }
  // Never retry a commit after an uncertain network response. Read the stored cursor on the next claim.
  result.parse(await invoke("finish",changes));
}

export async function runNfseJob(authorization:string|null, invoke:InvokeNfse, source=provider) {
  const match=authorization?.match(/^Bearer ([a-f0-9]{64})$/);
  if (!match) throw Error("forbidden");
  const job=assignment.extend({credential}).strict().parse(await invoke("claim",{token:match[1]}));
  await collect(invoke,job,job.credential,source);
}

export async function runNfseBeta(input:unknown, user:Access, invoke:InvokeNfse, source=provider) {
  const parsed=command.safeParse(input);
  if (!parsed.success) throw Error("bad_request");
  const op=parsed.data;
  if (op.action==="connect") {
    const reserved=await invoke("reserve",user);
    const failure=z.object({error:z.enum(["busy","rate_limit"])}).safeParse(reserved);
    if (failure.success) throw Error(failure.data.error);
    const job=assignment.strict().parse(reserved);
    await collect(invoke,job,{pfx:op.pfx,passphrase:op.passphrase},source,user);
  } else if (op.action==="disconnect") {
    result.parse(await invoke("disconnect",user));
  }
  const filters=op.action==="read"?{month:op.month,offset:op.offset}:{};
  return nfsePosition.parse(await invoke("read",{...user,...filters}));
}
