import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { createBetaFetch } from "../lib/supabase/support-beta.ts";
import { availablePeriods, closingPdf, closingResult, notices } from "../lib/monthly-closing.ts";
import { balances, byCategory, readCents } from "../lib/finance-book.ts";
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
  data.live.finance.source.inCents = 0;
  assert.deepEqual(closingPdf(data,"Sorocaba",frozen,true).rows, original.rows);
  assert.notDeepEqual(closingPdf(data,"Sorocaba",undefined,true).rows, original.rows);
  assert.deepEqual(closingPdf(data,"Sorocaba",frozen,true).supplement,original.supplement);
  assert.notDeepEqual(closingPdf(data,"Sorocaba",undefined,true).supplement,original.supplement);
  assert.ok(original.supplement.rows.some(row => row[1].includes("Lucro líquido")));
  const restricted = structuredClone(frozen);
  restricted.report.finance.basis = null;
  const redacted = closingPdf(data,"Sorocaba",restricted,true);
  assert.ok(redacted.supplement.rows.some(row => row[2] === "Restrito"));
  assert.ok(!redacted.supplement.rows.some(row => row[1].includes("Lucro líquido")));
  delete restricted.report.finance;
  assert.equal(closingPdf(data,"Sorocaba",restricted,true).supplement,undefined);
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
  assert.equal(doc.getPageCount(), 2);
});

test("os campos da base preservam centavos, ausência e sinal do saldo inicial", () => {
  assert.equal(readCents("R$ 1.250,07"),125007);
  assert.equal(readCents("-1,2",true),-120);
  assert.equal(readCents(" "),null);
  assert.equal(readCents("0"),0);
  for (const value of ["-40","1,234","10.00","1e5","abc"]) assert.throws(() => readCents(value));
});

test("o caixa beta confere por dia, forma de pagamento e categoria, inclusive no mês parcial", async t => {
  clock(t);
  const app = client();
  const totals = new Set();
  for (const [scope,through] of [[{},"2026-11-30"],[{p_unit_code:"salto_de_pirapora"},"2026-11-30"],
    [{p_month:"2026-12-01"},"2026-12-23"],[{p_month:"2026-02-01"},"2026-02-28"]]) {
    const data = await read(app,scope);
    const book = data.live.finance;
    const { source, basis } = book;
    const result = balances(book);
    const sum = values => values.reduce((a,b) => a+b,0);
    assert.equal(book.throughDay,through);
    assert.equal(book.failed,false);
    assert.equal(source.days.at(-1).day,through);
    assert.equal(source.days.length,Number(through.slice(-2)));
    assert.equal(sum(source.days.map(d => d.inCents)),source.inCents);
    assert.equal(sum(source.days.map(d => d.outCents)),source.outCents);
    assert.equal(sum(Object.values(source.methods)),source.inCents);
    assert.equal(sum(byCategory(source.expenses).map(e => e.cents)),source.outCents);
    for (const row of source.days) {
      assert.equal(row.outCents,sum(source.expenses.filter(e => e.day === row.day).map(e => e.cents)));
    }
    assert.equal(basis.expenseCents,sum(source.expenses.filter(e => e.competence === data.month).map(e => e.cents)));
    assert.equal(result.final,result.days.at(-1).balance);
    assert.equal(result.final,basis.openingCents + source.inCents - source.outCents);
    assert.equal(result.profit,basis.revenueCents-basis.expenseCents);
    assert.equal(result.partial,false);
    assert.equal(result.methodGap,0);
    const missing={...source,methods:{...source.methods,transfer:null}};
    assert.equal(balances({...book,source:missing}).methodGap,source.methods.transfer);
    assert.equal(balances({...book,basis:null}).profit,null);
    assert.equal(balances({...book,failed:true}).profit,null);
    assert.equal(balances({...book,basis:{...basis,undatedCents:1}}).partial,true);
    totals.add(source.inCents);
  }
  assert.equal(totals.size,4);
});

test("as revisões da base beta invalidam prévias, preservam fechamentos e não saem desta sessão", async t => {
  clock(t);
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("Acesso externo"); });
  const app = client();
  const review = changes => app.rpc("set_month_basis",{
    p_unit_code:"sorocaba",p_month:"2026-11-01",p_revision:0,p_opening:-3400,p_revenue:null,
    p_extra:5000,p_excluded:1800,p_note:"  Ajuste    interno   ",...changes,
  });
  const draft = await read(app);
  for (const invalid of [{p_revision:null},{p_opening:1e11},{p_revenue:-1},{p_extra:-1},{p_excluded:-2},
    {p_revenue:1.5},{p_extra:null},{p_note:"  "},{p_note:"a".repeat(401)},{p_excluded:draft.live.finance.basis.expenseCents+1}]) {
    assert.equal((await review(invalid)).error.code,"22023");
  }
  assert.equal((await review({p_unit_code:"todas"})).error.code,"42501");
  assert.equal((await review()).data,true);
  assert.equal((await review()).error.code,"40001");
  assert.equal((await call(app,{p_action:"close",p_preview:draft.live})).error.code,"40001");
  const updated = await read(app);
  const book = updated.live.finance;
  assert.equal(book.basis.revision,1);
  assert.equal(book.basis.note,"Ajuste interno");
  assert.equal(book.basis.openingCents,-3400);
  assert.equal(book.basis.revenueSource,"clinicorp");
  assert.equal(book.basis.revenueCents,draft.live.finance.basis.automaticRevenueCents);
  assert.equal(balances(book).profit,balances(draft.live.finance).profit-3200);
  assert.equal(balances(book).costs,book.basis.expenseCents+3200);
  assert.deepEqual(book.source,draft.live.finance.source);
  const closed = await read(app,{p_action:"close",p_preview:updated.live});
  assert.deepEqual(closed.history[0].report.finance,book);
  const second = {p_revision:1,p_revenue:3070000,p_opening:null,p_extra:0,p_excluded:0,p_note:null};
  assert.equal((await review(second)).error.code,"22023");
  await read(app,{p_action:"reopen",p_revision:1,p_note:"Corrigir base"});
  assert.equal((await review(second)).data,true);
  const revised = await read(app);
  assert.equal(revised.live.finance.basis.revision,2);
  assert.equal(revised.live.finance.basis.revenueSource,"manual");
  assert.equal(revised.live.finance.basis.automaticRevenueCents,book.basis.automaticRevenueCents);
  assert.equal(balances(revised.live.finance).final,null);
  assert.equal(balances(revised.live.finance).profit,3070000-book.basis.expenseCents);
  assert.equal((await call(app,{p_action:"close",p_revision:2,p_preview:updated.live})).error.code,"40001");
  const latest = await read(app,{p_action:"close",p_revision:2,p_preview:revised.live});
  assert.deepEqual(latest.history[0].report.finance,revised.live.finance);
  assert.deepEqual(latest.history[2].report.finance,book);
  assert.equal((await read(app,{p_month:"2026-10-01"})).live.finance.basis.revision,0);
  assert.equal((await read(app,{p_unit_code:"salto_de_pirapora"})).live.finance.basis.revision,0);
  assert.equal((await read(client())).live.finance.basis.revision,0);
  assert.equal(network.mock.callCount(),0);
});

test("divergência do Clinicorp fica visível na prévia e no PDF e impede um resultado definitivo", async t => {
  clock(t);
  const data=await read(client());
  const book=data.live.finance;
  book.failed=true;
  book.source.incomeReview={summaryCents:book.source.inCents,flowCents:book.source.inCents-12345};
  data.blocked.push("finance");
  const parsed=closingResult.parse(data);
  assert.equal(balances(parsed.live.finance).profit,null);
  const result=balances(parsed.live.finance);
  assert.equal(result.final,null);
  assert.equal(result.days.at(-1).balance,result.change);
  assert.equal(result.methodGap,-12345);
  assert.match(notices(parsed).join(" "),/123,45.*bloqueado/);
  const pdf=closingPdf(parsed,"Unidade",undefined,true);
  assert.match(pdf.supplement.subtitle,/123,45.*bloqueado/);
  assert.ok(pdf.supplement.rows.some(row=>row[1]==="Lucro líquido gerencial" && row[2]==="Pendente"));
});

const dre = async (app, p_month = "2026-12-01") => {
  const { data, error } = await app.rpc("monthly_dre", { p_month });
  assert.equal(error, null);
  assert.equal(data.month, p_month);
  assert.equal(data.readAt, new Date().toISOString());
  return data;
};

test("a DRE beta compara as duas unidades com os dados do fechamento e os últimos 12 meses de São Paulo", async t => {
  clock(t);
  const app = client();
  const statement = await dre(app);
  assert.equal(statement.today, "2026-12-23");
  assert.deepEqual(statement.units.map(unit => unit.code), ["sorocaba", "salto_de_pirapora"]);
  const periods = availablePeriods().reverse();
  for (const unit of statement.units) {
    assert.deepEqual(unit.months.map(row => row.month), periods);
    for (const row of unit.months) {
      const { live } = await read(app, { p_unit_code: unit.code, p_month: row.month });
      const { source, basis, throughDay, checkedAt } = live.finance;
      assert.equal(basis.revenueSource, "clinicorp");
      assert.equal(basis.revenueIssue, null);
      assert.ok(basis.procedureCount > 0);
      assert.equal(basis.revenueCents, basis.automaticRevenueCents);
      assert.notEqual(basis.revenueCents, source.salesCents);
      assert.notEqual(basis.revenueCents, source.inCents);
      assert.deepEqual(row, {
        month: row.month, throughDay, checkedAt, available: true, failed: false, closed: false,
        incomeReview: false, excludedAccount: false, partialHistory: false,
        receivedCents: source.inCents, paidCents: source.outCents, salesCents: source.salesCents,
        automaticRevenueCents: basis.automaticRevenueCents, procedureCount: basis.procedureCount,
        revenueSource: basis.revenueSource, revenueIssue: basis.revenueIssue,
        expenseCents: basis.expenseCents, undatedCents: basis.undatedCents,
        revenueCents: basis.revenueCents, extraCostsCents: basis.extraCostsCents,
        excludedCents: basis.excludedCents, categories: byCategory(source.expenses),
      });
    }
  }
  assert.notEqual(statement.units[0].months[0].paidCents, statement.units[1].months[0].paidCents);
  assert.equal((await dre(app, "2026-01-01")).units[0].months.length, 1);
  for (const p_month of ["2025-12-01", "2026-00-01", "2026-11-30", "2027-01-01", null]) {
    assert.equal((await app.rpc("monthly_dre", { p_month })).error.code, "22023");
  }
  assert.equal((await app.rpc("monthly_dre", { p_month: "2026-11-01", p_action: "close" })).error.code, "22023");
  t.mock.timers.setTime(Date.parse("2027-01-01T03:00:00Z"));
  const next = await dre(app, "2027-01-01");
  assert.equal(next.today, "2027-01-01");
  assert.deepEqual(next.units[0].months.map(row => row.month), [...periods.slice(1), "2027-01-01"]);
  assert.equal(next.units[0].months.at(-1).throughDay, "2027-01-01");
});

test("a DRE beta reflete ajustes, fechamento e reabertura sem notas, rede ou impacto em outra sessão", async t => {
  clock(t);
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("Acesso externo"); });
  const app = client();
  const initial = await dre(app);
  const target = result => result.units[0].months.at(-2);
  const review = (p_revision, p_revenue) => app.rpc("set_month_basis", {
    p_unit_code: "sorocaba", p_month: "2026-11-01", p_opening: -7000, p_revision,
    p_revenue, p_extra: 2400, p_excluded: 105, p_note: "Revisão interna",
  });
  assert.equal((await review(0, null)).data, true);
  const draft = await read(app);
  await read(app, { p_action: "close", p_preview: draft.live, p_note: "Fechado no teste" });
  const closed = await dre(app);
  assert.deepEqual(target(closed), { ...target(initial), extraCostsCents: 2400,
    excludedCents: 105, closed: true });
  assert.deepEqual(closed.units[1], initial.units[1]);
  assert.deepEqual(closed.units[0].months.at(-1), initial.units[0].months.at(-1));
  assert.doesNotMatch(JSON.stringify(closed), /Revisão interna|Fechado no teste|openingCents|note|actor/);
  await read(app, { p_action: "reopen", p_revision: 1, p_note: "Correção" });
  assert.equal((await review(1, 0)).data, true);
  const revised = await dre(app);
  assert.deepEqual(target(revised), { ...target(closed), revenueCents: 0, revenueSource: "manual", closed: false });
  assert.deepEqual(revised.units[1], initial.units[1]);
  assert.deepEqual(revised.units[0].months.at(-1), initial.units[0].months.at(-1));
  const zero = await read(app);
  assert.equal(balances(zero.live.finance).profit, -balances(zero.live.finance).costs);
  assert.equal(balances(zero.live.finance).margin, null);
  assert.deepEqual(zero.history[1].report, draft.live);
  assert.equal((await review(2, null)).data, true);
  assert.deepEqual(target(await dre(app)), { ...target(closed), closed: false });
  const restored = await read(app);
  assert.deepEqual(restored.live.finance.basis, { ...draft.live.finance.basis, revision: 3 });
  assert.deepEqual(restored.history, zero.history);
  assert.deepEqual(await dre(client()), initial);
  assert.equal(network.mock.callCount(), 0);
});
