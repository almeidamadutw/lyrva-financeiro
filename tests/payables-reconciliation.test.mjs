import assert from "node:assert/strict";
import { test } from "node:test";
import { reconcileSorocaba } from "../lib/payables-reconciliation.ts";

const from = "2026-12-01", to = "2026-12-31";
const bill = (id, fields = {}) => ({
  id, supplier: "Clínica Beta", category: "Materiais", due: from, cents: 101,
  kind: "variable", interestCents: null, penaltyCents: 0, ...fields,
});
const run = (previous, incoming, settled = []) => reconcileSorocaba(previous, incoming, settled, from, to);

test("concilia o mês em centavos, conserva outros meses e separa ausências de baixas", () => {
  const before = bill("A", { due: "2026-11-30" });
  const after = bill("B", { due: "2027-01-01" });
  const old = [before, bill("C"), bill("D"), bill("E"), bill("F"), after];
  const update = bill("D", { due: to, cents: 51, interestCents: 1 });
  const incoming = [bill("G", { due: to }), update, bill(" c ", { supplier: "CLÍNICA BETA " })];
  const settled = [" e "];
  for (const list of [old, incoming, settled]) {
    list.forEach(Object.freeze);
    Object.freeze(list);
  }
  const result = run(old, incoming, settled);
  assert.deepEqual(result, {
    items: [before, bill("C"), update, bill("F"), after, bill("G", { due: to })],
    added: 1, changed: 1, removed: 1, unchanged: 1, missing: ["F"],
  });
  assert.equal(result.items.reduce((sum, row) => sum + row.cents, 0), 556);
  assert.deepEqual(run(result.items, incoming, settled), {
    ...result, added: 0, changed: 0, removed: 0, unchanged: 3,
  });
  result.items[0].cents++;
  result.items.at(-1).cents++;
  assert.equal(before.cents, 101);
  assert.equal(incoming[0].cents, 101);
});

test("consulta vazia conserva pendências, somente baixas explícitas zeram a posição", () => {
  const previous = [bill("P")];
  assert.deepEqual(run(previous, []), {
    items: previous, added: 0, changed: 0, removed: 0, unchanged: 0, missing: ["P"],
  });
  assert.deepEqual(run(previous, [], ["P"]), {
    items: [], added: 0, changed: 0, removed: 1, unchanged: 0, missing: [],
  });
});

test("compara cada campo do título, inclusive zero e encargos desconhecidos", () => {
  for (const fields of [
    { category: "Laboratório" }, { kind: "fixed" }, { cents: 1 }, { due: to },
    { interestCents: 0 }, { penaltyCents: null },
  ]) {
    const result = run([bill("A")], [bill("a", fields)]);
    assert.equal(result.changed, 1);
    assert.deepEqual(result.items, [bill("A", fields)]);
  }
});

test("recusa IDs repetidos, baixa contraditória e troca de fornecedor", () => {
  const duplicated = [bill("a"), bill(" A ")];
  assert.throws(() => run(duplicated, []), /repetido/);
  assert.throws(() => run([], duplicated), /repetido/);
  assert.throws(() => run([], [], ["A", " a "]), /repetido/);
  assert.throws(() => run([], [bill("A")], ["a"]), /baixa/);
  assert.throws(() => run([bill("A")], [bill("a", { supplier: "Outro" })]), /fornecedor/);
});

test("valida datas e impede mover ou baixar títulos de outro período", () => {
  for (const due of ["2026-11-30", "2027-01-01"]) {
    const other = [bill("A", { due })];
    assert.throws(() => run([], other), /fora do período/);
    assert.throws(() => run(other, [bill("a")]), /fora do período/);
    assert.throws(() => run(other, [], ["A"]), /fora do período/);
  }
  assert.throws(() => reconcileSorocaba([], [], [], to, from), /Período/);
  assert.throws(() => reconcileSorocaba([], [], [], "2026-02-29", to), /Período/);
  assert.throws(() => run([], [bill("A", { due: "2026-12-32" })]));
});

test("recusa dados inválidos sem divulgar os títulos na mensagem de erro", () => {
  for (const fields of [
    { cents: 0 }, { cents: -1 }, { cents: 1.5 }, { cents: NaN }, { cents: 100000000000 },
    { interestCents: -1 }, { penaltyCents: 1.1 }, { id: " " }, { supplier: "" },
    { unit: "salto_de_pirapora" },
  ]) {
    const rows = [bill("privado", fields)];
    assert.throws(() => run([], rows), e => !e.message.includes("privado"));
    assert.throws(() => run(rows, []));
  }
  assert.throws(() => run([], [], [" "]));
});

test("limite de 1.000 considera a posição completa após as baixas", () => {
  const full = Array.from({ length: 1000 }, (_, i) => bill(String(i), { cents: 99999999999 }));
  assert.throws(() => run(full, [bill("extra")]), /1.000/);
  assert.equal(run(full, [bill("extra")], ["0"]).items.length, 1000);
});
