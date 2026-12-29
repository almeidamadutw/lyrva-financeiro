import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { parseNfseBatch } from "../lib/nfse-parser.ts";

const cnpj = "12345678000000";
const receiver = "00000000001";
const namespace = "http://www.sped.fazenda.gov.br/nfse";
const keyOf = (number, issuer = cnpj, city = "3552205") =>
  city + "12" + issuer + number.padStart(13, "0") + "2612" + "12345AB120";
const key = keyOf("41");
const xml = (k = key, extra = "") => `<NFSe xmlns="${namespace}" versao="1.02"><infNFSe Id="NFS${k}">
  <nNFSe>000${Number(k.slice(23, 36))}</nNFSe><ambGer>${k[7]}</ambGer><cStat>100</cStat>
  <dhProc>2026-12-02T00:08:41-03:00</dhProc><emit><CNPJ>${k.slice(9, 23)}</CNPJ></emit>
  <valores><vLiq>349.98</vLiq></valores><DPS><infDPS><tpAmb>1</tpAmb><dhEmi>2026-11-30T23:59:59-03:00</dhEmi>
  <dCompet>2026-11-29</dCompet><tpEmit>1</tpEmit><cLocEmi>${k.slice(0, 7)}</cLocEmi>${extra}
  <prest><CNPJ>${k.slice(9, 23)}</CNPJ></prest><toma><CPF>${receiver}</CPF><xNome>Teste privado</xNome></toma>
  <valores><vServPrest><vServ>351.19</vServ></vServPrest></valores></infDPS></DPS></infNFSe>
  <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:KeyInfo/></ds:Signature></NFSe>`;
const row = (NSU, text = xml(), ChaveAcesso = key, TipoDocumento = "NFSE") => ({
  NSU, ChaveAcesso, TipoDocumento, ArquivoXml: gzipSync(text).toString("base64"),
});
const event = (nsu, code, k = key) => row(nsu, `<evento xmlns="${namespace}">
  <infEvento Id="EVT${k}${code}001"><pedRegEvento><infPedReg><tpAmb>1</tpAmb>
  <chNFSe>${k}</chNFSe><e${code}><xDesc>Teste</xDesc></e${code}></infPedReg>
  </pedRegEvento></infEvento></evento>`, k, "EVENTO");
const batch = (...LoteDFe) => ({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", TipoAmbiente: "PRODUCAO", LoteDFe });
const parse = (...rows) => parseNfseBatch(batch(...rows), 0, cnpj);
const bad = fn => assert.throws(fn, { message: "invalid_batch" });

test("ADN separa nota emitida de tomada e de outra unidade, sem carregar XML, assinatura ou nome", () => {
  const other = keyOf("41", "11111111000000");
  const salto = keyOf("42", cnpj, "3545308");
  const result = parseNfseBatch(batch(row("0008"), row(9, xml(other), other), row(10, xml(salto), salto),
    event(11, "101101", other)), 7, cnpj);
  assert.deepEqual(result, {
    lastNsu: 11, scanned: 4, events: [],
    invoices: [{ key, number: "41", issuedOn: "2026-12-02", competence: "2026-11-29", cents: 35119, recipient: receiver }],
  });
  assert.equal(parse(row(1, xml().replace(/<toma>.*?<\/toma>/, ""))).invoices[0].recipient, null);
  assert.equal(parse(row(1, xml().replace("<tpEmit>1", "<tpEmit>2"))).invoices.length, 0);
});

test("ADN lê camelCase e exige referências de XML consistentes quando a chave externa está ausente", () => {
  const zero = row(1, xml().replace("351.19", "0.00"));
  const data = { tipoAmbiente: "PRODUCAO", statusProcessamento: "DOCUMENTOS_LOCALIZADOS", loteDFe: [
    { nsu: 1, chaveAcesso: null, tipoDocumento: "NFSE", arquivoXml: zero.ArquivoXml },
    { ...event(2, "101101"), ChaveAcesso: null },
  ] };
  const result = parseNfseBatch(data, 0, cnpj);
  assert.equal(result.invoices[0].cents, 0);
  assert.equal(result.events[0].key, key);
  bad(() => parse({ ...row(1, xml().replace("NFS" + key, "NFS" + keyOf("42"))), ChaveAcesso: null }));
});

test("ADN registra cancelamento, deferimento e substituição, sem confundir solicitação ou indeferimento", () => {
  for (const code of ["101101", "105104", "305101", "105102"]) {
    assert.deepEqual(parse(event(1, code)).events, [{ key, status: code === "105102" ? "replaced" : "cancelled" }]);
  }
  assert.deepEqual(parse(event(1, "101103"), event(2, "105105")).events, []);
  bad(() => parse({ ...event(1, "101103"), TipoEvento: "CANCELAMENTO" }));
  bad(() => parse({ ...event(1, "101101"), ChaveAcesso: keyOf("42") }));
  const prev = keyOf("40");
  const result = parse(row(1, xml(key, `<subst><chSubstda>${prev}</chSubstda></subst>`)),
    { ...event(2, "105102", prev), ChaveAcesso: "EVT" + prev + "105102001" }, event(3, "101101", prev));
  assert.deepEqual(result.events, [{ key: prev, status: "replaced" }]);
  assert.equal(result.invoices[0].key, key);
});

test("ADN só avança uma sequência válida, sem regressões, lacunas, erros mistos ou documento parcial", () => {
  const empty = { TipoAmbiente: "PRODUCAO", StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO",
    LoteDFe: null, Erros: [{ Codigo: "E2220" }] };
  assert.deepEqual(parseNfseBatch(empty, 10, cnpj), { lastNsu: 10, scanned: 0, invoices: [], events: [] });
  assert.equal(parseNfseBatch({ erros: [{ codigo: "E2220" }] }, 3, cnpj).lastNsu, 3);
  for (const body of [{}, batch(), batch(row(1), row(1)), batch(row(2)), batch(row(0)),
    batch(row(1), row(3)), batch(row(1), row(2, "<NFSe>")), { ...empty, LoteDFe: [row(1)] },
    { ...empty, Erros: [{ Codigo: "E2220" }, { Codigo: "E2212" }] },
    { ...batch(row(1)), TipoAmbiente: "HOMOLOGACAO" }, { ...batch(row(1)), Alertas: [{}] },
    { ...batch(row(1)), erros: [], Erros: [{}] }, batch({ ...row(1), TipoDocumento: "NENHUM" }),
    batch({ ...row(1), ArquivoXml: "invalido" }), batch(...Array.from({ length: 51 }, (_, i) => row(i + 1)))]) {
    bad(() => parseNfseBatch(body, 0, cnpj));
  }
});

test("ADN rejeita chaves, valores, datas e documentos XML inseguros sem expor dados", () => {
  const good = xml();
  for (const text of [good.replace(namespace, "urn:outra"), good.replace("351.19", "351.193"),
    good.replace("2026-11-29", "2026-02-29"), good.replace("00041", "00042"), good.replace("<tpAmb>1", "<tpAmb>2"),
    good.replace(cnpj, "11111111000000"), good.replace("<cLocEmi>3552205", "<cLocEmi>3545308"),
    good.replace("<vServ>", "<vServ>900.01</vServ><vServ>"), good.replace("<vServ>", '<vServ xmlns="">'),
    good.replace("<prest>", "<prest><CPF>00000000002</CPF>"), good.replace("Teste privado", "&ausente;"),
    '<!DOCTYPE NFSe [<!ENTITY a "x">]>' + good, good.replace("Teste privado", "x".repeat(1024 * 1024))]) {
    bad(() => parse(row(1, text)));
  }
});
