import assert from "node:assert/strict";
import { test } from "node:test";
import { createMonthlyBeta } from "../lib/supabase/monthly-beta.ts";
import { createPayablesBeta } from "../lib/supabase/payables-beta.ts";
import { charge, matchesDate, payableSchema, rolledFlow, total } from "../lib/payables.ts";

const today = "2026-12-28";
const args = { p_month: "2026-12-01", p_unit_code: "sorocaba" };
const other = { ...args, p_unit_code: "salto_de_pirapora" };
async function read(api, request = args, date = today) {
  const response = api(request, date);
  assert.equal(response.status, 200);
  const result = payableSchema.parse(await response.json());
  assert.equal(result.today, date);
  assert.equal(result.month, request.p_month);
  return result.units;
}
async function reject(api, request, code = "22023") {
  const response = api(request, today);
  assert.equal(response.status, code === "40001" ? 409 : code === "42501" ? 403 : 400);
  assert.equal((await response.json()).code, code);
}

test("contas beta reproduzem as saídas diárias e o saldo do fechamento de cada unidade sem rede", async t => {
  const network = t.mock.method(globalThis, "fetch", () => { throw Error("Rede indisponível"); });
  const api = createPayablesBeta();
  const closing = createMonthlyBeta(today + "T15:00:00Z");
  for (const p_month of [args.p_month, "2026-02-01"]) {
    const units = await read(api, { p_month });
    assert.deepEqual(units.map(u => u.code), [args.p_unit_code, other.p_unit_code]);
    for (const [i,u] of units.entries()) {
      const book = await closing("monthly_closing", { p_month, p_unit_code:u.code }, {id:i+1,code:u.code}, today).json();
      const { source, basis, throughDay } = book.live.finance;
      assert.equal(u.through, throughDay);
      assert.equal(u.paidCents, source.outCents);
      assert.deepEqual(u.paidRows, source.expenses.map(({day,category,cents}) => ({day,category,cents})));
      assert.deepEqual(u.costs.map(({day,category,cents}) => ({day,category,cents})), u.paidRows);
      assert.deepEqual(new Set(u.costs.map(c => c.kind)), new Set(["fixed","variable"]));
      assert.equal(u.cashCents, p_month === args.p_month ? basis.openingCents + source.inCents - source.outCents : null);
    }
  }
  assert.equal(network.mock.callCount(),0);
});

test("previsão inclui hoje, dias 6 e 29 e separa vencidas, encargos e prazos maiores", async () => {
  const api = createPayablesBeta();
  const units = await read(api,{ p_month:args.p_month, p_unit_code:null });
  for (const u of units) {
    const rows = range => u.position.items.filter(b => matchesDate(b.due,today,range));
    assert.deepEqual(["late","today","week","month","later"].map(r => rows(r).length), [1,1,2,4,1]);
    assert.ok(charge(rows("late"),"interestCents") > 0 && charge(rows("late"),"penaltyCents") > 0);
    assert.equal(total(rows("week")),u.forecast.out7);
    assert.equal(total(rows("month")),u.forecast.out30);
  }
  assert.equal(rolledFlow(units,today).out30,units[0].forecast.out30+units[1].forecast.out30);
});

test("conferir e reabrir preserva o status da compra e exige revisão, etapa e unidade corretas", async () => {
  const api = createPayablesBeta();
  const [initial] = await read(api);
  assert.deepEqual(initial.purchases.map(p=>[p.status,p.revision]),[["comprado",0],["recebido",0],["recebido",1]]);
  const order = initial.purchases[0];
  const check = { action:"check", id:order.id, revision:0, ref:"  CC-53/1  " };
  await reject(api,{ ...other,p_change:check });
  await reject(api,{ ...args,p_change:{...check,ref:null} });
  await reject(api,{ ...args,p_change:{...check,ref:"NF inválida"} });
  const [confirmed] = await read(api,{ ...args,p_change:check });
  assert.equal(confirmed.purchases[0].status,"comprado");
  assert.equal(confirmed.purchases[0].ref,"CC-53/1");
  assert.ok(confirmed.purchases[0].actor && confirmed.purchases[0].at);
  await reject(api,{ ...args,p_change:check },"40001");
  await reject(api,{ ...args,p_change:{...check,revision:1} });
  const [reopened] = await read(api,{ ...args,p_change:{...check,revision:1,ref:null} });
  assert.equal(reopened.purchases[0].ref,null);
  assert.equal(reopened.purchases[0].revision,2);
  assert.equal((await read(api,other))[0].purchases[0].revision,0);
  assert.equal((await read(createPayablesBeta()))[0].purchases[0].revision,0);
});

test("posição substitui a lista, reconhece repetição no dia, preserva caixa e limita o histórico", async () => {
  const api = createPayablesBeta();
  const [before] = await read(api);
  const item = { ...before.position.items[0], id:"TEST/123", interestCents:null };
  const submit = (revision, row=item) => ({...args,p_change:{action:"position",revision,items:[row]}});
  const [updated] = await read(api,submit(1));
  assert.deepEqual(updated.position.items,[item]);
  assert.deepEqual(updated.imports.map(i=>i.revision),[2,1]);
  assert.equal(updated.cashCents,before.cashCents);
  assert.deepEqual(updated.forecast,before.forecast);
  await reject(api,submit(1),"40001");
  const reordered = Object.fromEntries(Object.entries(item).reverse());
  assert.deepEqual((await read(api,submit(2,reordered)))[0].imports,updated.imports);
  assert.equal((await read(api,{...args,p_month:"2026-10-01"}))[0].position.revision,2);
  assert.equal((await read(api,other))[0].position.revision,1);
  assert.equal((await read(createPayablesBeta()))[0].position.revision,1);
  const next = "2026-12-29";
  assert.equal((await read(api,submit(2),next))[0].position.revision,3);
  for (let rev=3;rev<12;rev++) await read(api,submit(rev,{...item,cents:rev}),next);
  assert.deepEqual((await read(api,args,next))[0].imports.map(i=>i.revision),[12,11,10,9,8,7,6,5,4,3]);
});

test("recusa mês, código, operação, formato e título inválidos sem alterar a sessão", async () => {
  const api = createPayablesBeta();
  for (const p_month of ["2026-13-01","2027-01-01","2026-01-02","2025-12-01",null]) await reject(api,{p_month});
  await reject(api,{...args,p_unit_code:"salto"},"42501");
  const [initial] = await read(api);
  const bill = initial.position.items[0];
  const change = { action:"position",revision:1,items:[bill] };
  await reject(api,{p_month:args.p_month,p_change:change});
  for (const p_change of [{...change,extra:true},{...change,revision:-1},{...change,action:"delete"},[]])
    await reject(api,{...args,p_change});
  for (const items of [[],[bill,{...bill,id:bill.id.toLowerCase()}],[{...bill,due:"2026-02-29"}],
    [{...bill,supplier:" "}],[{...bill,cents:1.1}],[{...bill,penaltyCents:-1}],[{...bill,kind:"mistake"}]])
    await reject(api,{...args,p_change:{...change,items}});
  assert.deepEqual((await read(api))[0].position,initial.position);
});
