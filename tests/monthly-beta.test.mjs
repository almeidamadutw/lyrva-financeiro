import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { createBetaFetch } from "../lib/supabase/support-beta.ts";
import { availablePeriods, closingPdf, closingResult, notices } from "../lib/monthly-closing.ts";
import { downloadFinanceReport } from "../lib/finance-report-pdf.ts";

const client = () => createClient("https://beta.lyvra.invalid", "beta", {
  global: { fetch: createBetaFetch() }, accessToken: async () => null,
});
const call = (app, args = {}) => app.rpc("monthly_closing", {
  p_unit_code: "sorocaba", p_month: "2026-11-01", ...args,
});
const read = async (app, args) => {
  const { data, error } = await call(app, args);
  assert.equal(error, null);
  return closingResult.parse(data);
};
const clock = t => t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-23T17:00:00Z") });

test("a competência muda à meia-noite de São Paulo, inclusive na virada do ano", () => {
  assert.deepEqual(availablePeriods(new Date("2026-01-01T02:59:59Z")), []);
  assert.deepEqual(availablePeriods(new Date("2026-02-01T02:59:59Z")), ["2026-01-01"]);
  const after = availablePeriods(new Date("2027-01-01T03:00:00Z"));
  assert.equal(after.length, 13);
  assert.deepEqual(after.slice(0,2), ["2027-01-01", "2026-12-01"]);
});

test("o fechamento beta valida a prévia, preserva versões e só altera a unidade e sessão escolhidas", async t => {
  clock(t);
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("Acesso externo"); });
  const app = client();
  const draft = await read(app);
  assert.ok(draft.canClose);
  assert.deepEqual(draft.blocked, []);
  assert.equal(draft.live.receipts.coveredDays, 30);
  const close = { p_action: "close", p_revision: 0, p_preview: draft.live };
  const forged = structuredClone(close);
  forged.p_preview.receipts.receivedCents++;
  assert.equal((await call(app,forged)).error.code, "40001");
  const result = await read(app,close);
  assert.deepEqual(result.history[0].report, draft.live);
  assert.equal((await call(app,close)).error.code, "40001");
  const reopen = { p_action: "reopen", p_revision: 1 };
  for (const p_note of [null, "    ", "x".repeat(401)]) {
    assert.equal((await call(app,{ ...reopen, p_note })).error.code, "22023");
  }
  const opened = await read(app,{ ...reopen, p_note:"  Conferir   baixa  " });
  assert.equal(opened.history[0].note, "Conferir baixa");
  assert.equal(opened.history[0].report, null);
  const again = await read(app,{ ...close,p_revision:2 });
  assert.deepEqual(again.history.map(e => [e.revision,e.action]), [[3,"close"],[2,"reopen"],[1,"close"]]);
  assert.deepEqual(again.history[2], result.history[0]);
  assert.deepEqual((await read(app,{p_unit_code:"salto_de_pirapora"})).history, []);
  assert.deepEqual((await read(app,{p_month:"2026-10-01"})).history, []);
  assert.deepEqual((await read(client())).history, []);
  assert.equal(network.mock.callCount(), 0);
});

test("o beta bloqueia a confirmação do mês corrente e recusa filtros inválidos", async t => {
  clock(t);
  const app = client();
  const month = { p_month: "2026-12-01" };
  const active = await read(app,month);
  assert.equal(active.live.receipts.coveredDays, 23);
  assert.deepEqual(active.blocked, ["month"]);
  assert.equal(notices(active).length, 1);
  assert.equal((await call(app,{...month, p_action:"close", p_preview:active.live})).error.code, "22023");
  for (const p_month of ["2025-12-01","2026-03-02","2026-00-01","2027-01-01", null]) {
    assert.equal((await call(app,{ p_month })).error.code, "22023");
  }
  for (const p_unit_code of ["todas","fora",null]) {
    assert.equal((await call(app,{ p_unit_code })).error.code, "42501");
  }
  assert.equal((await call(app,{p_action:"pay"})).error.code, "22023");
  assert.equal((await read(app,month)).revision, 0);
});

test("o PDF do beta identifica a simulação e mantém os valores da versão salva", async t => {
  clock(t);
  const app = client();
  const draft = await read(app);
  const data = await read(app,{p_action:"close", p_preview:draft.live, p_note:"Texto interno"});
  const frozen = data.history[0];
  const original = closingPdf(data,"Sorocaba",frozen,true);
  data.live.receipts.receivedCents = 0;
  assert.deepEqual(closingPdf(data,"Sorocaba",frozen,true).rows, original.rows);
  assert.notDeepEqual(closingPdf(data,"Sorocaba",undefined,true).rows, original.rows);
  assert.match(original.title,/BETA.*Dados fictícios.*v1/);
  assert.equal(original.filename,"beta-lyvra-sorocaba-2026-11-v1.pdf");
  assert.doesNotMatch(JSON.stringify(original),/Texto interno/);
  let blob, download;
  t.mock.method(URL, "createObjectURL", file => { blob = file; return "blob:beta"; });
  globalThis.document = {
    createElement: () => ({ click() { download = this.download; }, remove() {} }),
    body: { appendChild() {} },
  };
  globalThis.window = { setTimeout() {} };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  await downloadFinanceReport(original);
  assert.equal(download,original.filename);
  const doc = await PDFDocument.load(await blob.arrayBuffer());
  assert.equal(doc.getTitle(),original.title);
  assert.equal(doc.getPageCount(), 1);
});
