import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { checkoutSource, checkoutUnit, emptyFilters, filterCheckouts, readCheckoutPages } from "../lib/checkout-review.ts";

const salto = { code: "salto_de_pirapora", name: "Salto", since: "2026-11-01", updated_at: "2026-12-23T12:30:00+00:00", last_error: false };
const sorocaba = { code: "sorocaba", name: "Sorocaba", since: null, updated_at: null, last_error: true };
function item(overrides = {}) {
  return {
    id: randomUUID(), unit_code: salto.code, unit_name: salto.name, patient_name: "Teste Á", approved_on: "2026-11-19",
    report_on: null, posted_on: null, paid_on: null, estimate_found: true,
    treatment_id: "9123456789123456", amount_cents: 24500, checkout_cents: 0, notes: null, contract: "unknown",
    nezva_signed: null, nezva_at: null, stage: "review", revision: 0, ...overrides,
  };
}

test("mantém a conferência separada dos abertos, inclusive para contratos assinados em ficha", () => {
  const review = item({ nezva_signed: true, nezva_at: salto.updated_at, notes: "  " });
  const partial = item({ checkout_cents: 10000, contract: "pending", notes: "Observação sintética" });
  const confirmed = item({ stage: "open", contract: "signed", approved_on: "2026-12-01" });
  const closed = item({ stage: "closed", patient_name: "Teste B" });
  const groups = (filters = {}) => filterCheckouts([review, partial, confirmed, closed], { ...emptyFilters, ...filters });
  assert.deepEqual(groups(), { review: [review, partial], open: [confirmed], closed: [closed] });
  assert.deepEqual(groups({ contract: "signed" }), { review: [], open: [confirmed], closed: [] });
  assert.deepEqual(groups({ month: "2026-11", notes: "yes", search: "  teste a " }).review, [partial]);
  assert.deepEqual(groups({ search: "9123456789123456", notes: "no" }).review, [review]);
  assert.deepEqual(groups({ month: "2026-11" }).open, []);
  assert.deepEqual(groups({ contract: "unknown" }).review, [review]);
});

test("lê todas as páginas da unidade e preserva o ID externo como texto", async () => {
  const rows = Array.from({ length: 501 }, (_, i) => item({ treatment_id: String(9123456789123456n + BigInt(i)) }));
  const offsets = [];
  const list = await readCheckoutPages("salto", async (code, offset) => {
    assert.equal(code, salto.code);
    offsets.push(offset);
    return { total: rows.length, units: [salto], items: rows.slice(offset, offset + 250) };
  });
  assert.deepEqual(offsets, [0, 250, 500]);
  assert.deepEqual(list.items, rows);
});

test("aceita listas vazias sem mascarar falhas ou histórico inicial", async () => {
  assert.equal(checkoutUnit("sorocaba"), sorocaba.code);
  const data = { items: [], total: 0, units: [sorocaba, salto] };
  const list = await readCheckoutPages("todas", async code => {
    assert.equal(code, null);
    return data;
  });
  assert.deepEqual(list, { ...data, units: [salto, sorocaba] });
});

test("descarta resposta incompleta, repetida, de outra unidade ou com alteração durante a carga", async () => {
  const rows = Array.from({ length: 250 }, () => item());
  const page = { items: rows, total: 251, units: [salto] };
  for (const invalid of [
    { items: [] }, { items: [rows[0]] }, { items: [item({ unit_code: sorocaba.code })] },
    { items: [item()], units: [sorocaba] }, { items: [item()], total: 252 },
    { items: [item()], units: [{ ...salto, updated_at: "2026-12-23T12:35:00Z" }] },
    { items: [item({ auto_source: "unknown" })] },
    { items: [item({ paid_on: "2026-02-31" })] }, { items: [item({ estimate_found: null })] },
    { items: [item({ amount_cents: 0.22 })] }, { items: [item({ stage: "paid" })] },
  ]) {
    await assert.rejects(readCheckoutPages("salto", async (_, offset) => offset ? { ...page, ...invalid } : page));
  }
  await assert.rejects(readCheckoutPages("sorocaba", async () => ({ items: [], units: [salto], total: 0 })));
});

test("mantém a situação conferida do relatório e distingue observação indisponível de um campo vazio", async () => {
  const report = { report_on: "2026-12-23", posted_on: "2026-11-19", paid_on: "2026-11-20" };
  const missing = item({ ...report, treatment_id: "interno", estimate_found: false, stage: "open" });
  const matched = item({ ...report, paid_on: null, stage: "open" });
  const toReview = item({ ...report, stage: "review" });
  const closed = item({ ...report, stage: "closed", notes: "  anotação  " });
  const items = [missing, matched, toReview, closed];
  const page = await readCheckoutPages("salto", async () => ({ items, units: [salto], total: items.length }));
  const groups = (filters = {}) => filterCheckouts(page.items, { ...emptyFilters, ...filters });
  assert.deepEqual(groups().open, [missing, matched]);
  assert.deepEqual(groups().review, [toReview]);
  assert.deepEqual(groups().closed, [{ ...closed, notes: "anotação" }]);
  assert.deepEqual(groups({ notes: "unavailable", month: "2026-11" }).open, [missing]);
  assert.deepEqual(groups({ notes: "no" }).open, [matched]);
  assert.deepEqual(groups({ notes: "yes" }).open, []);
  assert.deepEqual(groups({ search: "interno" }).open, []);
  assert.deepEqual(groups({ month: "2026-12" }).open, []);
});

test("separa a conciliação das duas unidades, o sinal da fonte, o relatório e a marcação da equipe", async () => {
  const opened = { stage: "open", posted_on: "2026-11-20", paid_on: "2026-12-03", checkout_cents: 5000 };
  const partial = item({ ...opened, auto_source: "partial" });
  const explicit = item({ ...opened, auto_source: "explicit", unit_code: sorocaba.code, unit_name: sorocaba.name });
  const manual = item({ stage: "open", auto_source: null });
  const report = item({ ...opened, report_on: "2026-12-23" });
  const noSource = item({ checkout_cents: 5000 });
  const items = [partial, explicit, manual, report, noSource];
  const page = await readCheckoutPages("todas", async () => ({ items, units: [salto, sorocaba], total: items.length }));
  const bySource = source => filterCheckouts(page.items, { ...emptyFilters, source });
  assert.deepEqual(page.items.map(checkoutSource), ["partial", "explicit", "manual", "report", "review"]);
  assert.deepEqual(bySource("").open, [partial, explicit, manual, report]);
  assert.deepEqual(bySource("partial").open, [partial]);
  assert.deepEqual(bySource("explicit").open, [explicit]);
  assert.deepEqual(bySource("manual").open, [manual]);
  assert.deepEqual(bySource("report").open, [report]);
  assert.deepEqual(bySource("review").review, [noSource]);
  assert.deepEqual(bySource("review").open, []);
});
