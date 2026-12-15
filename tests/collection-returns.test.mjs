import assert from "node:assert/strict";
import test from "node:test";
import { returnsSchema, filterReturns, returnsReport } from "../lib/collection-returns.ts";

const first = { patient: "Ágata", unit: "A", eventDay: "2026-10-01", paidDay: "2026-11-03", status: "confirmed", amount: 120.4 };
const note = { ...first, patient: "Maria", status: "note" };
const unlinked = { ...first, patient: "Bia", status: "unlinked" };
const all = [first, note, unlinked];
const filters = { from: "", to: "", search: "" };

test("returns use the first paid day inclusively, independent of the original debt and agreement dates", () => {
  assert.deepEqual(filterReturns(all, { from: first.paidDay, to: first.paidDay, search: "  agata " }),
    { confirmed: [first], review: [] });
  assert.deepEqual(filterReturns(all, { ...filters, to: "2026-11-02" }), { confirmed: [], review: [] });
});

test("review cannot be included in confirmed PDFs or totals", () => {
  const { confirmed, review } = filterReturns(all, filters);
  const official = returnsReport(confirmed, "A", filters, false);
  assert.deepEqual(official.rows, [["Ágata", "A", "01/10/2026", "03/11/2026", first.amount.toLocaleString("pt-BR", {style:"currency", currency:"BRL"})]]);
  const pending = returnsReport(review, "A", filters, true);
  assert.match(pending.title, /para conferir/);
  assert.match(pending.rows[0].at(-1), /observação/);
  assert.match(pending.rows[1].at(-1), /Vínculo/);
  assert.throws(() => returnsReport(all, "A", filters, false));
  assert.throws(() => returnsReport(all, "A", filters, true));
  assert.match(returnsReport([], "A", filters, false).subtitle, /Nenhum registro/);
});

test("malformed or unconfirmed receipt data does not become a valid report", () => {
  assert.deepEqual(returnsSchema.parse(all), all);
  for (const fields of [{status:"promise"}, {paidDay:"2026-09-30"}, {eventDay:"2026-02-29"}, {amount:0}, {amount:null}]) {
    assert.equal(returnsSchema.safeParse([{ ...first, ...fields }]).success, false);
  }
});
