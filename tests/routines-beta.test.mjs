import { test } from "node:test";
import assert from "node:assert/strict";
import { createReviewBeta, createRoutinesBeta, goalsBeta } from "../lib/supabase/routines-beta.ts";

const december = { p_month: "2026-12-01" };
const clinic = { ...december, p_unit_code: "sorocaba" };
const task = { day: "2026-12-23", key: "payables", done: true, version: 0 };
const daily = ["payables", "receivables", "collections", "history"];
const keysOn = (unit, day) => unit.items.filter(item => item.day === day).map(item => item.key);
async function result(response) {
  assert.equal(response.status, 200);
  return response.json();
}
async function rejected(response, code) {
  assert.equal(response.ok, false);
  assert.equal((await response.json()).code, code);
}

test("a agenda começa em 23/12, abrange dias corridos e mostra o restante do mês", async () => {
  const run = createRoutinesBeta();
  const all = await result(run({ ...december, p_unit_code: null }, "2026-12-23"));
  assert.equal(all.today, "2026-12-23");
  assert.equal(all.month, december.p_month);
  assert.deepEqual(all.units.map(u => [u.id,u.code]), [[1,"sorocaba"],[2,"salto_de_pirapora"]]);
  for (const unit of all.units) {
    assert.equal(unit.firstBusiness, "2026-12-01");
    assert.equal(unit.items.length, 40);
    assert.ok(unit.items.every(item => item.day >= "2026-12-23" && !item.done && item.version === 0 &&
      item.at === null && item.actor === null));
    assert.deepEqual(keysOn(unit,"2026-12-25"), [...daily,"weekly_results"]);
    assert.deepEqual(keysOn(unit,"2026-12-27"), daily);
    assert.deepEqual(keysOn(unit,"2026-12-28"), [...daily,"weekly_review","week_ahead"]);
    assert.deepEqual(keysOn(unit,"2026-12-31"), [...daily,"closing"]);
    assert.deepEqual(unit.history, []);
  }
});

test("primeiro útil respeita fins de semana e feriados fixos e o fechamento usa o último dia corrido", async () => {
  const run = createRoutinesBeta();
  for (const [month, start, last] of [
    ["2027-01","04","31"], ["2027-05","03","31"], ["2028-02","01","29"],
    ["2028-05","02","31"], ["2037-11","03","30"],
  ]) {
    const first = month + "-" + start;
    const { units:[unit] } = await result(run({ ...clinic, p_month: month + "-01" }, first));
    assert.equal(unit.firstBusiness, first);
    assert.deepEqual(keysOn(unit,first).slice(-3), ["opening","monthly_outlook","report"]);
    assert.deepEqual(unit.items.filter(i => i.key === "opening").map(i => i.day), [first]);
    assert.deepEqual(unit.items.filter(i => i.key === "closing").map(i => i.day), [month + "-" + last]);
  }
});

test("marcar e desfazer conserva autoria, versões e histórico por sessão, unidade, tarefa e mês", async t => {
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("Acesso externo"); });
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-24T02:59:59Z") });
  const run = createRoutinesBeta();
  const day = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const save = patch => run({ ...clinic, p_change: { ...task, ...patch } }, day());
  const first = (await result(save({}))).units[0];
  assert.equal(first.history.length, 1);
  assert.deepEqual(first.history[0], { ...task, version: 1, actor: "Suporte · Beta", at: new Date().toISOString() });
  assert.deepEqual(first.items[0], first.history[0]);
  assert.equal(first.items[1].version, 0);
  await rejected(save({ done: false }), "40001");
  await rejected(save({ version: 1 }), "40001");
  await rejected(save({ day: "2026-12-24" }), "22023");
  t.mock.timers.tick(1000);
  const undone = (await result(save({ done: false, version: 1 }))).units[0];
  assert.deepEqual(undone.history.map(i => [i.version,i.done]), [[2,false],[1,true]]);
  assert.deepEqual(undone.items[0], undone.history[0]);
  assert.deepEqual(undone.history[1], first.history[0]);
  const tomorrow = (await result(save({ day: "2026-12-24" }))).units[0];
  assert.equal(tomorrow.history[0].version, 1);
  assert.equal(tomorrow.history[0].day, "2026-12-24");
  const all = await result(run(december, day()));
  assert.deepEqual(all.units[0], tomorrow);
  assert.deepEqual(all.units[1].history, []);
  assert.deepEqual((await result(run({ ...clinic, p_month:"2027-01-01" }, "2027-01-01"))).units[0].history, []);
  assert.deepEqual((await result(createRoutinesBeta()(clinic,day()))).units[0].history, []);
  assert.equal(network.mock.callCount(), 0);
});

test("a simulação recusa datas, ações e unidades inválidas antes de alterar o histórico", async () => {
  const run = createRoutinesBeta(), day = "2026-12-23";
  for (const p_month of ["2026-11-01", "2026-12-05", "2026-13-01", "2027-01-01", null]) {
    await rejected(run({ p_month },day), "22023");
  }
  await rejected(run({ ...december, p_change: task },day), "22023");
  await rejected(run({ ...december, p_unit_code: "fora" },day), "42501");
  for (const p_change of [false, [], {}, { ...task, day:"2026-12-22" }, { ...task, day:"2027-01-01" },
    { ...task, key:"weekly_review" }, { ...task, key:"closing" }, { ...task, key:"missing" },
    { ...task, version:-1 }, { ...task, version:0.2 }, { ...task, version:1e9 },
    { ...task, done:"true" }, { ...task, actor:"Teste" }]) {
    await rejected(run({ ...clinic, p_change },day), "22023");
  }
  assert.deepEqual((await result(run(clinic,day))).units[0].history, []);
});

test("metas do beta respeitam unidade e mantêm as contagens dentro de cada base", async () => {
  const { units } = await result(goalsBeta(null));
  assert.equal(units.length, 2);
  assert.deepEqual((await result(goalsBeta())).units, units);
  assert.deepEqual((await result(goalsBeta("todas"))).units, units);
  assert.deepEqual((await result(goalsBeta(""))).units, units);
  for (const unit of units) {
    assert.deepEqual((await result(goalsBeta(unit.code))).units, [unit]);
    assert.ok(unit.followed <= unit.eligible && unit.multiple <= unit.eligible && unit.over90 <= unit.eligible);
    assert.ok(unit.reviewedWeek <= unit.multiple && unit.reviewed90 <= unit.over90);
    assert.ok(unit.missingChannel <= unit.attempts);
    assert.ok(unit.awaiting >= 0);
  }
  await rejected(goalsBeta("fora"), "42501");
});

test("a revisão beta é única por boleto e dia de São Paulo, com histórico isolado por sessão", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-24T02:59:59Z") });
  const review = createReviewBeta();
  const today = "2026-12-23", tomorrow = "2026-12-24";
  const empty = { history: [], canRegister: true };
  assert.deepEqual(await result(review(12, false, today)), empty);
  const saved = await result(review(12, true, today));
  assert.deepEqual(saved, { history: [{ day: today, actor: "Suporte · Beta", at: new Date().toISOString() }], canRegister: false });
  t.mock.timers.tick(500);
  assert.deepEqual(await result(review(12, true, today)), saved);
  assert.deepEqual(await result(review(12, false, today)), saved);
  assert.deepEqual(await result(review(13, false, today)), empty);
  assert.deepEqual(await result(createReviewBeta()(12, false, today)), empty);
  t.mock.timers.tick(500);
  assert.deepEqual(await result(review(12, false, tomorrow)), { ...saved, canRegister: true });
  const next = await result(review(12, true, tomorrow));
  assert.equal(next.canRegister, false);
  assert.deepEqual(next.history.map(row => row.day), [tomorrow, today]);
  assert.deepEqual(next.history[1], saved.history[0]);
});
