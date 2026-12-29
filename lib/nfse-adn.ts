// Node worker only. The PFX is loaded into an isolated TLS context rather than
// attached to the request URL, body, headers, or a process-wide HTTPS agent.
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import type { IncomingMessage } from "node:http";

type Identity = { pfx: Buffer; passphrase: string };
type Query = Identity & { cnpj: string; nsu: number };
const host = "adn.nfse.gov.br";
const maxBytes = 8 * 1024 * 1024;

function identity({ pfx, passphrase }: Identity) {
  try {
    if (!Buffer.isBuffer(pfx) || !pfx.length || pfx.length > 256 * 1024 ||
        typeof passphrase !== "string" || !passphrase || passphrase.length > 1024 ||
        passphrase.includes("\0")) throw new Error();
    const secureContext = tls.createSecureContext({ pfx, passphrase, minVersion: "TLSv1.2" });
    // Read the local leaf without opening a network connection. The ADN itself
    // decides if the certificate chain and representation are authorized.
    const local = new tls.TLSSocket(new net.Socket(), { secureContext });
    try {
      const cert = local.getX509Certificate();
      const now = Date.now();
      if (!cert || cert.validFromDate.getTime() > now || cert.validToDate.getTime() <= now)
        throw new Error();
      return { secureContext, expiresAt: cert.validToDate.toISOString() };
    } finally {
      local.destroy();
    }
  } catch {
    throw new Error("certificate");
  }
}

export function validateAdnCertificate(input: Identity): string {
  return identity(input).expiresAt;
}

async function readResponse(response: IncomingMessage): Promise<unknown> {
  const status = response.statusCode ?? 0;
  if (status === 429) throw new Error("rate_limit");
  if (status === 401 || status === 403) throw new Error("denied");
  if (status >= 500) throw new Error("unavailable");
  if (![200, 400, 404].includes(status) ||
      !/^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(response.headers["content-type"] ?? "") ||
      Number(response.headers["content-length"]) > maxBytes) throw new Error("invalid_response");

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("invalid_response");
    chunks.push(chunk);
  }
  if (!response.complete) throw new Error("unavailable");

  const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  if (!data || Array.isArray(data) || typeof data !== "object") throw new Error("invalid_response");
  const errors: unknown = data.Erros ?? data.erros;
  if (errors != null && !Array.isArray(errors)) throw new Error("invalid_response");
  if (errors?.length) {
    const codes = errors.map(entry => entry?.Codigo ?? entry?.codigo);
    if (codes.some(code => /^E221[0-4]$/.test(code))) throw new Error("certificate");
    if (codes.some(code => ["E2241", "E2243", "E2245"].includes(code))) throw new Error("denied");
    if ((status === 404 || status === 200) && codes.length === 1 && codes[0] === "E2220") return data;
    throw new Error("invalid_response");
  }
  if (status !== 200) throw new Error("invalid_response");
  return data;
}

// Never follow redirects or retry automatically. The scheduler owns the NSU and
// the mandatory pause when the distribution queue has been exhausted.
export async function requestAdn(input: Query): Promise<unknown> {
  const { cnpj, nsu } = input;
  if (typeof cnpj !== "string" || !/^\d{14}$/.test(cnpj) || !Number.isSafeInteger(nsu) || nsu < 0)
    throw new Error("denied");
  const { secureContext } = identity(input);
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const options: https.RequestOptions & { secureContext: tls.SecureContext } = {
        hostname: host, servername: host, port: 443, agent: false, secureContext,
        rejectUnauthorized: true, signal: AbortSignal.timeout(20_000),
        path: `/contribuintes/DFe/${nsu}?lote=true&cnpjConsulta=${cnpj}`,
        headers: { Accept: "application/json", "Accept-Encoding": "identity" },
      };
      const request = https.get(options, response => {
        readResponse(response).then(resolve, error => {
          response.destroy();
          reject(error);
        });
      });
      request.once("error", reject);
    });
  } catch (error) {
    // Native exceptions may include a document, a taxpayer identifier or a URL.
    if (error instanceof Error && ["certificate", "rate_limit", "denied", "invalid_response"].includes(error.message))
      throw new Error(error.message);
    if (error instanceof SyntaxError || error instanceof TypeError) throw new Error("invalid_response");
    throw new Error("unavailable");
  }
}
