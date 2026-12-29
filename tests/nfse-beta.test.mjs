import test from "node:test";
import assert from "node:assert/strict";
import { nfsePosition, nfseProblem } from "../lib/nfse-beta.ts";

const row = {
  number: "123", issuedOn: "2026-12-08", competence: "2026-11-30", cents: 15020,
  status: "active", match: "candidate", paidOn: "2026-11-30",
};
const data = {
  unit: "sorocaba", month: "2026-12", offset: 0, connected: true, issuerSuffix: "0000",
  expiresAt: null, lastSuccess: "2026-12-20T05:10:00-03:00", nextTry: null, latest: "success",
  total: 2, activeCount: 1, matchedCount: 1, activeCents: 15020,
  items: [row, { ...row, number: "124", status: "replaced", match: "none", paidOn: null }],
};
const valid = change => nfsePosition.safeParse({ ...data, ...change }).success;

test("NFS-e de Sorocaba preserva o histórico após desconectar e exclui notas inativas do total", () => {
  assert.ok(valid({}));
  assert.ok(valid({ connected: false, latest: "disconnected" }));
  assert.ok(valid({ items: [row, { ...data.items[1], status: "cancelled" }] }));
  for (const change of [{ activeCount: 2 }, { matchedCount: 0 }, { activeCents: 30040 },
    { activeCents: 15019 }, { month: "2026-11" }, { unit: "salto" }, { items: [] }]) assert.ok(!valid(change));
});

test("NFS-e rejeita dados extras, datas incompatíveis e confirmações de boleto em notas canceladas", () => {
  for (const extra of [{ recipient: "INVÁLIDO" }, { key: "teste" }, { paidOn: null },
    { status: "cancelled" }, { match: "ambiguous" }, { paidOn: "2026-12-09" }]) {
    assert.ok(!valid({ items: [{ ...row, ...extra }, data.items[1]] }));
  }
  assert.ok(!valid({ pfx: "teste" }));
  assert.equal(nfseProblem("stack trace"), nfseProblem("unavailable"));
  assert.equal(nfseProblem("constructor"), nfseProblem("unavailable"));
});

test("NFS-e valida o tamanho das páginas do mês e os totais parciais", () => {
  const page = { total: 52, offset: 50, activeCount: 51, matchedCount: 2, activeCents: 1000000 };
  assert.ok(valid(page));
  assert.ok(!valid({ ...page, offset: 51 }));
  assert.ok(!valid({ ...page, total: 53 }));
  assert.ok(!valid({ ...page, matchedCount: 52 }));
  assert.ok(!valid({ ...page, activeCents: 15019 }));
});
