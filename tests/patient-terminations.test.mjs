import test from "node:test";
import assert from "node:assert/strict";
import { matchesTermination, monthlyDue, progress, splitAmount, terminationSchema } from "../lib/patient-terminations.ts";

const today = "2026-12-16";
const entry = {
  id: "00000000-0000-4000-8000-000000000001", unit_id: 1, patient_name: "Ágata Teste",
  reason: "Mudança", cancelled_on: "2026-10-01", signed: false, signed_on: null, revision: 1,
  direction: "refund", method: "Pix", total_cents: 10000,
  parts: splitAmount(10000, 3).map((cents, i) => ({ cents, due_on: monthlyDue("2026-10-10", i), paid: i === 0, paid_on: null })),
};
test("monthly suggestions recover the original day after a short month", () => {
  assert.equal(monthlyDue("2025-01-31",1),"2025-02-28");
  assert.equal(monthlyDue("2024-01-31",1),"2024-02-29");
  assert.equal(monthlyDue("2024-01-31",2),"2024-03-31");
  assert.equal(monthlyDue("2024-12-31",1),"2025-01-31");
  assert.equal(monthlyDue("",1),null);
});
test("installments always add up to the agreement in cents", () => {
  assert.deepEqual(splitAmount(10000,3), [3334,3333,3333]);
  for (let n=1; n<=360; n++) assert.equal(splitAmount(125651,n).reduce((s,a) => s+a,0),125651);
  for (const n of [0,-2,1.3,361,NaN]) assert.deepEqual(splitAmount(10000,n),[]);
  assert.deepEqual(splitAmount(2,3),[]);
});
test("progress uses unpaid installments, including out-of-order payments", () => {
  assert.deepEqual(progress(entry,today), {balance:6666, paidCount:1, next:"2026-11-10", overdue:true, complete:false});
  const partial = { ...entry, parts: entry.parts.map((p,i) => ({ ...p, paid:i!==1 })) };
  assert.equal(progress(partial,"2026-11-10").overdue,false);
  assert.equal(progress(partial,today).balance,3333);
  assert.ok(matchesTermination(partial,today,"agata","refund","partial"));
  assert.ok(!matchesTermination(partial,today,"agata","receive","partial"));
  assert.ok(matchesTermination(partial,today,"","","overdue"));
});
test("settlement and signature are independent", () => {
  const paid = {...entry, parts:entry.parts.map(p=>({...p,paid:true}))};
  assert.ok(matchesTermination(paid,today,"","","paid"));
  assert.ok(matchesTermination(paid,today,"","","unsigned"));
  assert.ok(!progress(paid,today).complete);
  assert.ok(progress({...paid,signed:true},today).complete);
  const free = {...entry,direction:"none",total_cents:0,method:null,parts:[]};
  assert.ok(terminationSchema.safeParse(free).success);
  assert.ok(!progress(free,today).complete);
  assert.ok(progress({...free,signed:true},today).complete);
  assert.ok(!matchesTermination(free,today,"","","paid"));
});
test("inconsistent values cannot become a valid agreement", () => {
  assert.ok(terminationSchema.safeParse(entry).success);
  for (const change of [{reason:" "}, {total_cents:0}, {patient_name:" "},{signed_on:today},{method:null},{direction:"none"}]) {
    assert.ok(!terminationSchema.safeParse({...entry,...change}).success);
  }
});
