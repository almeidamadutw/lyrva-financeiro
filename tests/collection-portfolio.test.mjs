import assert from "node:assert/strict";
import test from "node:test";
import { completePortfolio, groupByPatient, summarizePortfolio, verifiedCents } from "../lib/collection-portfolio.ts";

function title(id, count, amount, unit = 1) {
  return {
    id, unit_id: unit, patient_id: 8, installment_id: id, overdue_count: count, open_amount: amount,
    source_verified_at: "2026-12-22T10:00:00Z", status: "pending_contact", installment_status: "overdue",
    is_eligible: true,
  };
}
const balance = row => ({
  unitId: row.unit_id, patientId: row.patient_id, amountCents: verifiedCents(row), eligible: row.is_eligible,
});

test("separa as carteiras por unidade e conta cada título, inclusive dois de mesmo valor", () => {
  const one = title(1, 1, "75.89");
  const two = [title(2, 2, "84.57", 2), title(3, 2, "84.57", 2)];
  assert.ok(completePortfolio([one], "one"));
  assert.ok(completePortfolio(two, "multiple"));
  assert.equal(completePortfolio([one, ...two], "one"), false);
  assert.equal(completePortfolio([one, ...two], "multiple"), false);
  const all = [one, ...two].map(balance);
  assert.equal(groupByPatient(all).size, 2);
  assert.equal(summarizePortfolio(all).cents, 24503);
  assert.equal(summarizePortfolio(two.map(balance)).cents, 16914);
});

test("um recorte de mês não muda a contagem, nem o total integral por paciente", () => {
  const rows = [
    { ...title(1, 3, 100.6), due_date: "2026-10-15" },
    { ...title(2, 3, 50.25), due_date: "2026-11-15", source_verified_at: null },
    { ...title(3, 3, 10.19), due_date: "2026-12-22", is_eligible: false },
  ];
  assert.equal(completePortfolio(rows, "multiple"), true);
  assert.deepEqual(summarizePortfolio(rows.map(balance)), { patients: 1, count: 3, cents: 11079, scheduled: 1, unverified: 1 });
  const december = rows.filter(r => r.due_date.startsWith("2026-12"));
  assert.equal(december[0].overdue_count, 3);
  assert.equal(summarizePortfolio(december.map(balance)).cents, 1019);
  assert.equal(verifiedCents(rows[1]), null);
});

test("rejeita uma leitura incompleta ou incompatível com a carteira", () => {
  const first = title(1, 2, 20);
  const second = title(2, 2, 99);
  for (const bad of [[first], [first, first], [first, {...second,overdue_count:3}],
    [first,{...second, status:"closed"}], [first,{...second, installment_status:"paid"}],
    [first,{...second, installment_status:"cancelled"}], [first,{...second, open_amount:0}]]) {
    assert.equal(completePortfolio(bad, "multiple"), false);
  }
  assert.equal(completePortfolio([{...first,overdue_count:null}], "one"), false);
  assert.ok(completePortfolio([], "multiple"));
  assert.deepEqual(summarizePortfolio([]), { patients: 0, count: 0, cents: 0, scheduled: 0, unverified: 0 });
});
