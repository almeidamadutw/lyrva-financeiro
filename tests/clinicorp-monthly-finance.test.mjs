import assert from "node:assert/strict";
import test from "node:test";

import { parseReport } from "../supabase/functions/clinicorp-monthly-finance/report.mjs";

const window = { business: "42", start: "2026-12-01", end: "2026-12-31" };

function sample() {
  const row = {
    BusinessId: 42, Open: "", Type: "CREDIT", AtomicDate: 20261231,
    PatientName: "Synthetic patient", Description: "Synthetic description", PatientId: 88888,
  };
  const summary = {
    ClinicId: 42, From: window.start, To: window.end,
    TotalSales: 91.33, TotalIncome: 1.31, TotalExpenses: 6.6,
    values: [
      { ...row, id: 1, Amount: 2, Category: "  Conta\n mensal ", AP_CompetenceMonth: "DEZ/2026" },
      { ...row, id: 2, Amount: 0.1 + 0.2, Type: "DEBIT", AtomicDate: 20261201 },
      { ...row, id: 3, Amount: 1, Category: "Conta mensal", CompetenceAtomicDate: 20261218 },
      { ...row, id: 4, Amount: 3.5, Category: "Conta mensal", AP_CompetenceMonth: "NOV/2026",
        CompetenceAtomicDate: 20261231 },
      { ...row, id: 5, Amount: 0.1, AtomicDate: 20261201, Category: "  " },
      { ...row, id: 6, Amount: 1.005, Type: "DEBIT" },
      { ...row, id: 7, Amount: 999, Open: "X" },
      { ...row, id: 8, Amount: 45, BusinessId: 73, Source: "PATIENT_AP" },
      { ...row, id: 9, Amount: 101, BusinessId: 73, Source: "PATIENT_MANUAL_POST", Type: "DEBIT" },
    ],
  };
  const cashFlow = [{
    month: "December", in: 1.31, out: 6.60, in_forecast: 20.55, out_forecast: 0,
    cash: 0, bank_slip: 0.3, credit_card: 1.01, check: null, debit: 80, unknown: 50,
  }];
  return { summary, cashFlow };
}

function rejected(code, mutate) {
  const { summary, cashFlow } = sample();
  const query = { ...window };
  mutate(summary, cashFlow, query);
  assert.throws(() => parseReport(summary, cashFlow, query), { message: code });
}

test("book days and expense groups reconcile without returning the source entries", () => {
  const { summary, cashFlow } = sample();
  const report = parseReport(summary, cashFlow, window);
  assert.deepEqual(report, {
    salesCents: 9133, inCents: 131, outCents: 660, forecastInCents: 2055, forecastOutCents: 0,
    methods: {
      cash: 0, bank_slip: 30, credit_card: 101, debit_card: null, check: null, transfer: null, health_insurance: null,
    },
    days: [
      { day: "2026-12-01", inCents: 30, outCents: 10 },
      { day: "2026-12-31", inCents: 101, outCents: 650 },
    ],
    expenses: [
      { day: "2026-12-01", category: "Sem categoria", competence: null, cents: 10 },
      { day: "2026-12-31", category: "Conta mensal", competence: "2026-11-01", cents: 350 },
      { day: "2026-12-31", category: "Conta mensal", competence: "2026-12-01", cents: 300 },
    ],
  });
  assert.deepEqual(parseReport({ ...summary, values: [...summary.values].reverse() }, cashFlow, window), report);
  assert.doesNotMatch(JSON.stringify(report), /Synthetic|88888|Patient|Description|BusinessId/);
});

test("empty and partial months work with explicit zero totals and all method fields", () => {
  const query = { business: 42, start: "2026-11-01", end: "2026-11-23" };
  const summary = {
    ClinicId: 42, From: query.start, To: query.end, TotalSales: 0, TotalIncome: 0, TotalExpenses: 0, values: [],
  };
  const methods = { cash: 0, bank_slip: 0, credit_card: 0, debit_card: 0, check: 0, transfer: 0, health_insurance: 0 };
  const flow = { month: "November", in: 0, out: 0, in_forecast: 12.345, out_forecast: 0.01, ...methods };
  assert.deepEqual(parseReport(summary, [flow], query), {
    salesCents: 0, inCents: 0, outCents: 0, forecastInCents: 1235, forecastOutCents: 1, methods, days: [], expenses: [],
  });
});

test("scope and month must match before any data is accepted", () => {
  rejected("scope", s => { s.ClinicId = 73; });
  rejected("scope", s => { s.ClinicId = "42"; });
  rejected("scope", s => { s.BusinessId = 73; });
  rejected("scope", (s, f) => { f[0].ClinicId = 73; });
  rejected("scope", s => { delete s.values[0].BusinessId; });
  rejected("month", (s, f) => { f[0].month = "November"; });
  rejected("dates", s => { s.To = "2026-12-30"; });
  rejected("dates", s => { s.From = "2026-12-01T00:00:00Z"; });
  rejected("dates", (s, f, q) => { s.To = q.end = "2027-01-01"; });
  rejected("dates", (s, f, q) => { s.To = q.end = "2026-12-32"; });
});

test("invalid calendar dates and unrecognized competence cannot move a posting", () => {
  for (const value of [20261130, 20270101, 20261232, "20261230", 20261201.1, null]) {
    rejected("dates", s => { s.values[0].AtomicDate = value; });
  }
  rejected("dates", s => { s.values[2].CompetenceAtomicDate = 20260229; });
  rejected("dates", s => { s.values[3].AP_CompetenceMonth = "ABC/2026"; });
  const { summary, cashFlow } = sample();
  for (const [index, label] of "JAN FEV MAR ABR MAI JUN JUL AGO SET OUT NOV DEZ".split(" ").entries()) {
    summary.values[0].AP_CompetenceMonth = label + "/2027";
    const result = parseReport(summary, cashFlow, window);
    const entry = result.expenses.find(item => item.cents === 200);
    assert.equal(entry.competence, "2027-" + String(index + 1).padStart(2, "0") + "-01");
  }
});

test("even one cent of divergence against either source prevents the report", () => {
  rejected("totals", s => { s.TotalIncome += 0.01; });
  rejected("totals", (s, f) => { f[0].out -= 0.01; });
  rejected("totals", s => { s.values[0].Amount -= 0.01; });
  rejected("totals", s => { s.values[1].Amount += 0.01; });
  rejected("totals", s => { s.values[1].BusinessId = 73; });
  rejected("duplicate", s => { s.values.push({ ...s.values[0] }); });
});

test("invalid values and overflow produce safe error codes", () => {
  for (const bad of [0, -1, 0.001, "2", null, NaN, Infinity, 1e20, {}, []]) {
    rejected("amounts", s => { s.values[0].Amount = bad; });
  }
  rejected("amounts", s => { s.TotalSales = "Synthetic patient"; });
  rejected("amounts", (s, f) => { f[0].transfer = -1; });
  rejected("amounts", (s, f) => { delete f[0].in_forecast; });
  rejected("amounts", s => { s.values[0].Amount = s.values[2].Amount = 5e13; });
});

test("reject ambiguous flow responses, identities, states and dimensions", () => {
  rejected("shape", (s, f) => { f.push({ ...f[0] }); });
  rejected("shape", (s, f) => { f.length = 0; });
  rejected("shape", s => { s.values = {}; });
  rejected("shape", s => { s.values[0].Open = "unknown"; });
  rejected("shape", s => { s.values[0].Type = "unknown"; });
  rejected("shape", s => { s.values[0].id = Number.MAX_SAFE_INTEGER + 1; });
  rejected("shape", s => { delete s.values[0].id; });
  rejected("shape", s => { s.values[0].Category = "a\0b"; });
  rejected("shape", s => { s.values[0].Category = "a".repeat(121); });
  rejected("shape", s => { s.values[0].Category = {}; });
});

test("the dash marker falls back to competence date or remains unallocated, patient-side rows stay out", () => {
  const { summary, cashFlow } = sample();
  const before = parseReport(summary,cashFlow,window);
  summary.values[2].AP_CompetenceMonth = "-";
  summary.values[4].AP_CompetenceMonth = "-";
  summary.values[4].CompetenceAtomicDate = 0;
  for (const EntryType of ["PATIENT_AP","PATIENT_MANUAL_POST"]) {
    summary.values.push({ BusinessId:0, RelatedBusinessId:42, Type:"DEBIT", EntryType, Amount:200 });
  }
  assert.deepEqual(parseReport(summary,cashFlow,window),before);
});

test("a professional posting from a different account can explain an exact gap but never contributes to cash or expenses", () => {
  const {summary,cashFlow}=sample();
  const expected=parseReport(summary,cashFlow,window);
  summary.values.push({...summary.values[0],id:10,BusinessId:21,RelatedBusinessId:99,EntryType:"DENTIST_MANUAL_POST",Amount:10});
  summary.TotalExpenses+=10;
  assert.deepEqual(parseReport(summary,cashFlow,window),{...expected,excludedAccount:true});
  summary.values.at(-1).RelatedBusinessId=42;
  assert.throws(()=>parseReport(summary,cashFlow,window),/totals/);
  summary.values.at(-1).RelatedBusinessId=99;
  summary.TotalExpenses+=0.01;
  assert.throws(()=>parseReport(summary,cashFlow,window),/totals/);
});

test("provisional income preserves both totals and requires independent day and expense checks", () => {
  const {summary,cashFlow}=sample();
  const options={...window,allowIncomeReview:true};
  cashFlow[0].in=1.30;
  assert.throws(()=>parseReport(summary,cashFlow,window),/totals/);
  const pending=parseReport(summary,cashFlow,options);
  assert.equal(pending.inCents,131);
  assert.deepEqual(pending.incomeReview,{summaryCents:131,flowCents:130});
  summary.TotalIncome=1.32;
  assert.throws(()=>parseReport(summary,cashFlow,options),/totals/);
  cashFlow[0].in=1.31;
  assert.deepEqual(parseReport(summary,cashFlow,options).incomeReview,{summaryCents:132,flowCents:131});
  cashFlow[0].out+=0.01;
  assert.throws(()=>parseReport(summary,cashFlow,options),/totals/);
});

test("negative receipts require exact gross/net reconciliation and stay under review", () => {
  const {summary,cashFlow}=sample();
  const options={...window,allowIncomeReview:true};
  summary.values.push({...summary.values[1],id:23,Amount:-0.02});
  assert.throws(()=>parseReport(summary,cashFlow,options),/amounts/);
  cashFlow[0].in=1.29;
  const provisional=parseReport(summary,cashFlow,options);
  assert.deepEqual(provisional.incomeReview,{summaryCents:131,flowCents:129});
  assert.equal(provisional.days[0].inCents,28);
  assert.equal(provisional.outCents,660);
  summary.TotalIncome=1.32;
  assert.throws(()=>parseReport(summary,cashFlow,options),/totals/);
  summary.TotalIncome=1.31;
  summary.values.at(-1).AtomicDate=20261202;
  assert.throws(()=>parseReport(summary,cashFlow,options),/amounts/);
});
