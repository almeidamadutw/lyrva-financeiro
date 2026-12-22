import assert from "node:assert/strict";
import test from "node:test";
import { agreementReturns, returnsSchema, mergeReturns, filterReturns, returnsReport } from "../lib/collection-returns.ts";

const today = "2026-12-22";
const first = { patient: "Ágata", unit: "A", eventDay: "2026-01-01", paidDay: "2026-11-03", status: "confirmed", amount: 120.4 };
const note = { ...first, patient: "Maria", status: "note" };
const unlinked = { ...first, patient: "Bia", status: "unlinked" };
const legacy = [first, note, unlinked];
const filters = { from: "", to: "", search: "" };
const bill = { number: 1, id: "123", received: first.amount, paidDay: first.paidDay, manual: false };
const later = { number: 2, id: "124", received: 140, paidDay: "2026-11-04", manual: false };
const agreement = { patient: first.patient, unit: first.unit, id: "c:1", day: first.eventDay,
  status: "paid", parts: [later, bill], received: 260.4, late: 1 };
const tracked = (...rows) => agreementReturns({ today, rows });
const all = mergeReturns(tracked(agreement), legacy);

test("paid first bills from January 2026 stay visible regardless of later arrears, with inclusive payment dates", () => {
  assert.deepEqual(filterReturns(all, { from: first.paidDay, to: first.paidDay, search: "  agata " }),
    { confirmed: [{ ...first, source: "Clinicorp" }], review: [] });
  assert.deepEqual(filterReturns(all, { ...filters, to: "2026-11-02" }), { confirmed: [], review: [] });
  const old = { ...agreement, id: "c:2", day: "2025-12-31" };
  const secondOnly = { ...agreement, id: "c:3", status: "unpaid", parts: [later] };
  const review = { ...agreement, id: "c:4", status: "review" };
  assert.deepEqual(tracked(old, secondOnly, review).confirmed, []);
});

test("each agreement appears once, including manual payments, without summing later receipts", () => {
  const manual = { ...agreement, id: "c:2", parts: [{ ...bill, id: null, manual: true }] };
  assert.deepEqual(tracked(agreement, agreement, manual).confirmed,
    [{ ...first, source: "Clinicorp" }, { ...first, source: "Manual no LYVRA" }]);
});

test("legacy results stay in review, excluding overlaps by normalized person, unit and agreement or receipt date", () => {
  const same = { ...first, patient: " Agata ", unit: "a" };
  const rows = mergeReturns(tracked(agreement), [
    same, { ...same, paidDay: "2026-11-05" }, { ...same, eventDay: "2026-01-02" },
    { ...same, eventDay: "2026-01-02", paidDay: later.paidDay }, { ...same, eventDay: "2025-12-31" },
    { ...same, unit: "B" }, note, unlinked,
  ]);
  assert.deepEqual(rows.map(r => r.status), ["confirmed", "legacy", "note", "unlinked"]);
  assert.equal(rows[1].unit, "B");
  assert.deepEqual(filterReturns(mergeReturns(tracked(), legacy), filters).confirmed, []);
});

test("review cannot be included in confirmed PDFs or totals", () => {
  const { confirmed, review } = filterReturns(all, filters);
  const official = returnsReport(confirmed, "A", filters, false);
  assert.deepEqual(official.rows, [["Ágata", "A", "01/01/2026", "03/11/2026",
    first.amount.toLocaleString("pt-BR", {style:"currency", currency:"BRL"}), "Clinicorp"]]);
  assert.match(official.subtitle, /01\/01\/2026/);
  const pending = returnsReport(review, "A", filters, true);
  assert.match(pending.title, /para conferir/);
  assert.match(pending.rows[0].at(-1), /observação/);
  assert.match(pending.rows[1].at(-1), /Vínculo/);
  assert.throws(() => returnsReport(all, "A", filters, false));
  assert.throws(() => returnsReport(all, "A", filters, true));
  assert.throws(() => returnsReport([first], "A", filters, false));
  assert.match(returnsReport([], "A", filters, false).subtitle, /Nenhum registro/);
});

test("malformed or unconfirmed receipt data does not become a valid report", () => {
  assert.deepEqual(returnsSchema.parse(legacy), legacy);
  for (const fields of [{status:"promise"}, {paidDay:"2025-12-31"}, {eventDay:"2026-02-29"}, {amount:0}, {amount:null}]) {
    assert.equal(returnsSchema.safeParse([{ ...first, ...fields }]).success, false);
  }
  for (const fields of [{id:null}, {paidDay:null}, {paidDay:"2026-12-23"}, {paidDay:"2025-12-31"}, {received:0}]) {
    assert.throws(() => tracked({ ...agreement, parts: [{ ...bill, ...fields }] }));
  }
  assert.throws(() => tracked({ ...agreement, parts: [bill, bill] }));
});
