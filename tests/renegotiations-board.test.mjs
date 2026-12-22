import assert from "node:assert/strict";
import test from "node:test";
import {
  boardDefaults, boardReport, boardSheets, boardSummary, filterBoard, matchesView, monthlyPayments,
} from "../lib/renegotiations-board.ts";

const first = { number: 1, due: "2026-01-15", paidDay: "2026-01-16", received: 150.10, amount: 150.10, manual: false, overdue: false, review: false };
const late = { ...first, number: 2, due: "2026-02-15", paidDay: null, received: 0, overdue: true };
const paid = {
  id: "a", day: "2026-01-01", patient: "Teste Ágata", unit: "A", unitCode: "a", patientKey: "1", responsible: "Equipe",
  original: 350.33, offered: 300.20, received: 150.10, count: 3, promised: "2026-01-15",
  status: "paid", late: 1, review: false, parts: [first, late],
};
const other = { ...paid, id: "b", status: "waiting", received: 0, late: 0, parts: [], review: true };
const negotiating = { ...paid, id: "c", status: "negotiating", received: 0, late: 0, parts: [], promised: null };
const clue = { ...paid, id: "d", responsible: null, status: "review", review: true, reason: "Verificar vínculo" };
const rows = [paid, other, negotiating, clue];

test("Renegociações separa dívida, acordo, baixa e saldo, sem duplicar pacientes ou incluir pistas", () => {
  const totals = boardSummary(rows);
  assert.equal(totals.original, 700.66);
  assert.equal(totals.offered, 600.40);
  assert.equal(totals.received, 150.10);
  assert.equal(totals.balance, 450.30);
  assert.equal(totals.patients, 1);
  assert.equal(totals.closed, 2);
  assert.equal(totals.firstRate, 0.5);
  assert.equal(totals.negotiating, 1);
  assert.equal(totals.late, 1);
  assert.equal(totals.pending, 1);
  assert.equal(boardSummary([paid, { ...other, unitCode: "b" }]).patients, 2);
  assert.equal(boardSummary([negotiating, clue]).receivedRate, null);
  assert.equal(boardSummary([{ ...other, offered: null }]).balance, null);
});

test("Baixa do 1º boleto não oculta o atraso de outra parcela e não depende da ordem", () => {
  const row = { ...paid, parts: [late, first] };
  assert.equal(matchesView(row, "paid"), true);
  assert.equal(matchesView(row, "unpaid"), false);
  assert.equal(matchesView(row, "later"), true);
  assert.equal(matchesView(other, "pending"), true);
  assert.equal(matchesView(clue, "pending"), false);
  assert.equal(matchesView(clue, "all"), false);
  assert.equal(matchesView(clue, "review"), true);
  assert.deepEqual(filterBoard([row], { ...boardDefaults, basis: "first", from: first.paidDay, to: first.paidDay }), [row]);
});

test("Filtros inclusivos separam data do acordo e 1º pagamento, inclusive em janeiro", () => {
  assert.deepEqual(filterBoard([...rows, { ...paid, day: "2025-12-31" }], boardDefaults), rows);
  assert.deepEqual(filterBoard(rows, { ...boardDefaults, search: " agata ", responsible: "Equipe", to: "2026-01-01" }), [paid, other, negotiating]);
  assert.deepEqual(filterBoard(rows, { ...boardDefaults, responsible: "Sem autoria identificada" }), [clue]);
  assert.deepEqual(filterBoard(rows, { ...boardDefaults, basis: "first", to: "2026-01-15" }), []);
  assert.deepEqual(filterBoard(rows, { ...boardDefaults, basis: "first", to: "2026-01-16" }), [paid]);
});

test("Recebimentos mensais somam baixas manuais e do Clinicorp somente nos acordos", () => {
  const settled = { ...paid, parts: [first, { ...late, paidDay: "2026-02-17", manual: true, received: 150.10, overdue: false }] };
  assert.deepEqual(monthlyPayments([settled, clue]), [
    { month: "2026-01", first: 150.10, later: 0, total: 150.10 },
    { month: "2026-02", first: 0, later: 150.10, total: 150.10 },
  ]);
});

test("PDF e Excel exportam a seleção toda, sem misturar o histórico em conferência", () => {
  const many = Array.from({ length: 51 }, (_, id) => ({ ...paid, id: String(id) }));
  const pdf = boardReport(many, "paid", "A");
  assert.equal(pdf.rows.length, many.length);
  assert.ok(pdf.rows.every(r => r.length === pdf.columns.length));
  const sheets = boardSheets(many, "later", "A");
  assert.equal(sheets.length, 4);
  assert.equal(sheets[1].rows.length, many.length + 1);
  assert.equal(sheets[2].rows.length, many.length * 2 + 1);
  assert.ok(sheets.every(s => s.rows.every(r => r.length === s.rows[0].length)));
  assert.equal(boardSheets([clue], "review", "A").length, 1);
  assert.throws(() => boardSheets(rows, "all", "A"));
  assert.throws(() => boardReport([clue], "paid", "A"));
  assert.throws(() => boardReport([paid], "review", "A"));
});

test("Baixas e atrasos de boletos sugeridos ficam fora dos acordos e do caixa", () => {
  const row = { ...clue, suggestedPaidDay: "2026-01-10", suggestedLate: 2 };
  assert.equal(matchesView(row, "reviewPaid"),true);
  assert.equal(matchesView(row, "reviewLate"),true);
  assert.equal(matchesView(row, "paid"),false);
  assert.equal(boardSummary([row]).received,0);
  assert.equal(boardSheets([row], "reviewPaid", "Todas").length,1);
  assert.match(boardReport([row], "reviewLate","Todas").rows[0].at(-1),/10\/01\/2026/);
});
