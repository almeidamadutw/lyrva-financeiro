import { test } from "node:test";
import assert from "node:assert/strict";
import { procedureProduction } from "../supabase/functions/clinicorp-checkout-sync/production.mjs";

const item = {id: 23, TreatmentId: 5, Executed: "X", ExecutedDate: "2026-11-12",
  Amount: 990, FinalAmount: 189.71, StepsList: [{Amount: 3}], DentistName: "Não importar"};
const production = ProcedureList => procedureProduction({
  TreatmentId: "5", PatientName: "Não importar", ApprovedDate: "2025-09-01",
  Amount: 9999, ProcedureList,
}, "2026-12-15");

test("soma só o preço final de cada procedimento executado, sem replicar etapas ou dados pessoais", () => {
  assert.deepEqual(production([
    item,
    {...item, id: "9007199254740993", FinalAmount: 0},
    {...item, id: 25, FinalAmount: 1.005},
    {...item, id: 26, Deleted: "X"},
    {...item, id: 27, NotApproved: "X"},
    {id: 28, Executed: ""},
  ]), [
    {id: "23", day: "2026-11-12", cents: 18971},
    {id: "9007199254740993", day: "2026-11-12", cents: 0},
    {id: "25", day: "2026-11-12", cents: 101},
  ]);
});

test("converte instantes para São Paulo e preserva datas locais sem fuso", () => {
  for (const [ExecutedDate, day] of [
    ["2026-12-01T02:59:59.999Z", "2026-11-30"],
    ["2026-12-01T03:00:00Z", "2026-12-01"],
    ["2026-11-30T23:30:00-04:00", "2026-12-01"],
    ["2026-12-01T00:00:00", "2026-12-01"],
    ["2024-02-29", "2024-02-29"],
  ]) assert.equal(production([{...item, ExecutedDate}])[0].day, day);
});

test("uma lista sem execução difere de uma sem cobertura", () => {
  assert.deepEqual(production([{id: 11, Executed: ""}, {Deleted: "X"}, {NotApproved: "X"}]), []);
  for (const list of [null, undefined, {}, [], [null], [11], [item, {}], [[item]]])
    assert.equal(production(list), null);
});

test("um item ambíguo invalida a produção do orçamento inteiro", () => {
  for (const invalid of [
    {id: "23"}, {id: 0}, {id: 9007199254740992}, {id: {}}, {TreatmentId: 8}, {TreatmentId: 0},
    {Deleted: true}, {NotApproved: "S"}, {Executed: ""}, {Executed: true}, {Executed: "Y"},
    {ExecutedDate: "2026-02-29"}, {ExecutedDate: "2026-12-01T25:00:00Z"},
    {ExecutedDate: "2026-12-16"}, {ExecutedDate: null}, {ExecutedDate: 20261130},
    {FinalAmount: undefined}, {FinalAmount: "10.00"}, {FinalAmount: -1},
    {FinalAmount: Infinity}, {FinalAmount: Number.MAX_SAFE_INTEGER},
  ]) assert.equal(production([item, {...item, id: 24, ...invalid}]), null);
});
