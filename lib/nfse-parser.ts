import { gunzipSync } from "node:zlib";
import { SaxesParser } from "saxes";

export type NfseInvoice = {
  key: string;
  number: string;
  issuedOn: string;
  competence: string;
  cents: number;
  recipient: string | null;
};
export type NfseEvent = { key: string; status: "cancelled" | "replaced" };
export type NfseBatch = { lastNsu: number; scanned: number; invoices: NfseInvoice[]; events: NfseEvent[] };

const municipality = "3552205";
const namespace = "http://www.sped.fazenda.gov.br/nfse";
const signature = "http://www.w3.org/2000/09/xmldsig#";
// Production layouts 1.01 and 1.02 coexist. The last four characters before the
// check digit and the federal registration can be alphanumeric in layout 1.02.
const accessKey = /^\d{7}[12][12][0-9A-Z]{14}\d{22}[0-9A-Z]{4}\d$/;
const registration = /^[A-Z0-9]{12}\d\d$/;
const invalid = (): never => { throw new Error("invalid_batch"); };

function fields(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
  const out: Record<string, unknown> = Object.create(null);
  for (const [name, value] of Object.entries(input)) {
    const field = name.toLowerCase();
    if (Object.hasOwn(out, field)) invalid();
    out[field] = value;
  }
  return out;
}

function day(value: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value) ||
    new Date(value).toISOString().slice(0, 10) !== value) return invalid();
  return value;
}

function cents(value: string) {
  const parts = /^(0|[1-9]\d{0,14})(?:\.(\d\d))?$/.exec(value);
  if (!parts) return invalid();
  const amount = Number(parts[1] + (parts[2] ?? "00"));
  return Number.isSafeInteger(amount) ? amount : invalid();
}

function inScope(key: string, cnpj: string) {
  return key.startsWith(municipality) && key[8] === "2" && key.slice(9, 23) === cnpj;
}

type Element = { name: string; id?: string; children: Element[]; text: string };

// Only used with documents received directly from the authenticated ADN service.
// Do not accept uploaded XML, DTDs, external entities or markup from another namespace.
function readXml(xml: string) {
  const parser = new SaxesParser({ xmlns: true });
  const doc: Element = { name: "", children: [], text: "" };
  const stack = [doc];
  let count = 0;
  let skipping = 0;
  parser.on("doctype", invalid);
  parser.on("processinginstruction", invalid);
  parser.on("error", invalid);
  parser.on("xmldecl", ({ version, encoding }) => {
    if (version !== "1.0" || (encoding && encoding.toUpperCase() !== "UTF-8")) invalid();
  });
  parser.on("opentag", tag => {
    if (++count > 5000 || stack.length + skipping > 40) invalid();
    if (skipping || (tag.uri === signature && tag.local === "Signature")) {
      skipping++;
      return;
    }
    if (tag.uri !== namespace) invalid();
    const item: Element = { name: tag.local, id: tag.attributes.Id?.value, children: [], text: "" };
    stack[stack.length - 1].children.push(item);
    stack.push(item);
  });
  const write = (text: string) => { if (!skipping) stack[stack.length - 1].text += text; };
  parser.on("text", write);
  parser.on("cdata", write);
  parser.on("closetag", () => {
    if (skipping) skipping--;
    else stack.pop();
  });
  parser.write(xml).close();
  if (doc.children.length !== 1 || stack.length !== 1) return invalid();
  return doc.children[0];
}

function child(parent: Element, name: string, optional = false) {
  const matches = parent.children.filter(item => item.name === name);
  if (matches.length > 1 || (!optional && matches.length !== 1)) return invalid();
  return matches[0];
}

function value(parent: Element, name: string) {
  const item = child(parent, name);
  if (item.children.length || !item.text.trim()) return invalid();
  return item.text.trim();
}

function taxId(node: Element) {
  const cpf = child(node, "CPF", true);
  const cnpj = child(node, "CNPJ", true);
  if (node.children.filter(x => ["CPF", "CNPJ", "NIF", "cNaoNIF"].includes(x.name)).length > 1) return invalid();
  if (cpf) return /^\d{11}$/.test(value(node, "CPF")) ? cpf.text.trim() : invalid();
  if (cnpj) return registration.test(value(node, "CNPJ")) ? cnpj.text.trim() : invalid();
  return null;
}

function invoice(root: Element, externalKey: unknown, cnpj: string, result: NfseBatch) {
  const info = child(root, "infNFSe");
  const key = info.id?.slice(3);
  if (!key || !accessKey.test(key) ||
    (externalKey != null && externalKey !== key && externalKey !== info.id)) return invalid();
  const dps = child(child(info, "DPS"), "infDPS");
  const issuer = taxId(child(info, "emit"));
  const role = value(dps, "tpEmit");
  if (info.id !== "NFS" + key || !issuer || value(dps, "tpAmb") !== "1" ||
    !["1", "2", "3"].includes(role) || value(info, "ambGer") !== key[7] ||
    value(dps, "cLocEmi") !== key.slice(0, 7) || (issuer.length === 14 ? "2" : "1") !== key[8] ||
    issuer.padStart(14, "0") !== key.slice(9, 23)) invalid();
  if (!inScope(key, cnpj) || role !== "1") return;
  if (taxId(child(dps, "prest")) !== cnpj || !["100", "102", "103", "107"].includes(value(info, "cStat"))) invalid();
  const raw = value(info, "nNFSe");
  const number = raw.replace(/^0+/, "");
  if (!/^\d{1,13}$/.test(raw) || !number || raw.padStart(13, "0") !== key.slice(23, 36)) invalid();
  // dhProc is the generation time of the NFS-e. dhEmi inside infDPS is the
  // declaration timestamp, which may fall on an earlier calendar day.
  const issued = value(info, "dhProc");
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(issued) ||
    !Number.isFinite(Date.parse(issued))) invalid();
  const customer = child(dps, "toma", true);
  result.invoices.push({
    key, number, issuedOn: day(issued.slice(0, 10)), competence: day(value(dps, "dCompet")),
    cents: cents(value(child(child(dps, "valores"), "vServPrest"), "vServ")),
    recipient: customer ? taxId(customer) : null,
  });
  const replacement = child(dps, "subst", true);
  if (replacement) {
    const original = value(replacement, "chSubstda");
    if (!accessKey.test(original) || original === key || !inScope(original, cnpj)) invalid();
    result.events.push({ key: original, status: "replaced" });
  }
}

const cancellations = new Map([
  ["e101101", "CANCELAMENTO"], ["e105102", "CANCELAMENTO_POR_SUBSTITUICAO"],
  ["e105104", "CANCELAMENTO_DEFERIDO_ANALISE_FISCAL"], ["e305101", "CANCELAMENTO_POR_OFICIO"],
]);

function event(root: Element, externalKey: unknown, cnpj: string, kind: unknown, result: NfseBatch) {
  const info = child(root, "infEvento");
  const request = child(child(info, "pedRegEvento"), "infPedReg");
  const actions = request.children.filter(item => /^e\d{6}$/.test(item.name));
  const key = value(request, "chNFSe");
  if (!accessKey.test(key) || actions.length !== 1 || value(request, "tpAmb") !== "1") invalid();
  const action = actions[0].name;
  if (!info.id || !info.id.startsWith("EVT" + key + action.slice(1)) || !/^\d{3}$/.test(info.id.slice(59))) invalid();
  // ChaveAcesso is nullable in the ADN envelope. An event can identify the
  // related NFS-e or its complete EVT identifier. Both XML references must agree.
  if (externalKey != null && externalKey !== key && externalKey !== info.id &&
    externalKey !== info.id?.slice(3)) invalid();
  if (!inScope(key, cnpj)) return;
  const label = cancellations.get(action);
  if (label) {
    if (kind != null && kind !== label) invalid();
    result.events.push({ key, status: action === "e105102" ? "replaced" : "cancelled" });
  } else if (!/^e(?:101103|105105|202201|203202|204203|205204|202205|203206|204207|205208|30510[23])$/.test(action) ||
    [...cancellations.values()].includes(String(kind))) invalid();
}

/** Parse exactly one ADN lote. Fail the entire page before advancing its cursor. */
export function parseNfseBatch(body: unknown, lastNsu: number, cnpj: string): NfseBatch {
  try {
    const input = fields(body);
    const result: NfseBatch = { lastNsu, scanned: 0, invoices: [], events: [] };
    const errors = input.erros ?? [];
    const alerts = input.alertas ?? [];
    const rows = input.lotedfe ?? [];
    if (typeof cnpj !== "string" || !registration.test(cnpj) || !Number.isSafeInteger(lastNsu) || lastNsu < 0 ||
      !Array.isArray(errors) || !Array.isArray(alerts) ||
      alerts.length || !Array.isArray(rows) || rows.length > 50) return invalid();
    const empty = input.statusprocessamento === "NENHUM_DOCUMENTO_LOCALIZADO";
    const exhausted = errors.length === 1 && fields(errors[0]).codigo === "E2220";
    if (!rows.length && (input.tipoambiente === "PRODUCAO" || input.tipoambiente === undefined) &&
      ((empty && !errors.length) || (exhausted && (empty || input.statusprocessamento === undefined)))) return result;
    if (input.tipoambiente !== "PRODUCAO" || errors.length || !rows.length ||
      input.statusprocessamento !== "DOCUMENTOS_LOCALIZADOS") return invalid();
    let expanded = 0;
    for (const row of rows) {
      const { nsu: NSU, tipodocumento: TipoDocumento, tipoevento: TipoEvento, chaveacesso: key, arquivoxml: data } = fields(row);
      const nsu = typeof NSU === "string" && /^\d{1,19}$/.test(NSU) ? Number(NSU) : NSU;
      if (!Number.isSafeInteger(nsu) || nsu !== result.lastNsu + 1 ||
        typeof data !== "string" || !data || data.length > 1024 * 1024) return invalid();
      const compressed = Buffer.from(data, "base64");
      if (compressed.toString("base64") !== data) return invalid();
      const bytes = gunzipSync(compressed, { maxOutputLength: 1024 * 1024 });
      if ((expanded += bytes.length) > 12 * 1024 * 1024) return invalid();
      const root = readXml(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (TipoDocumento === "NFSE" || TipoDocumento === "EVENTO") {
        if (TipoDocumento === "NFSE" && root.name === "NFSe" && TipoEvento == null) invoice(root, key, cnpj, result);
        else if (TipoDocumento === "EVENTO" && root.name === "evento") event(root, key, cnpj, TipoEvento, result);
        else return invalid();
      } else if (!(TipoDocumento === "DPS" && root.name === "DPS") &&
        !(TipoDocumento === "PEDIDO_REGISTRO_EVENTO" && root.name === "pedRegEvento") &&
        !(TipoDocumento === "CNC" && root.name === "CNC")) return invalid();
      result.lastNsu = nsu;
      result.scanned++;
    }
    // The original can be referenced both by e105102 and the replacement's
    // chSubstda in this page. Keep one terminal status per invoice.
    const events = new Map<string, NfseEvent>();
    for (const item of result.events) {
      if (events.get(item.key)?.status !== "replaced") events.set(item.key, item);
    }
    result.events = [...events.values()];
    return result;
  } catch {
    // Do not let XML, taxpayer information or provider diagnostics escape.
    return invalid();
  }
}
