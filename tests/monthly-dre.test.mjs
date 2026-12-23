import { test } from "node:test";
import assert from "node:assert/strict";
import { createMonthlyBeta } from "../lib/supabase/monthly-beta.ts";
import { balances } from "../lib/finance-book.ts";
import { combined, drePdf, dreSchema, position, seriesFor, statement, variation } from "../lib/monthly-dre.ts";

const units = [{id:1,code:"sorocaba"},{id:2,code:"salto_de_pirapora"}];
const today="2026-12-23";
const stamp="2026-12-23T12:00:00Z";

async function dataFor(month="2026-11-01") {
  const get=createMonthlyBeta(stamp,units);
  return dreSchema.parse(await get("monthly_dre",{p_month:month},undefined,today).json());
}

test("DRE e fechamento aplicam os mesmos valores em todos os meses das duas unidades",async()=>{
  const data=await dataFor("2026-12-01");
  const get=createMonthlyBeta(stamp,units);
  for (const [i,u] of data.units.entries()) {
    for (const r of u.months) {
      const closing=await get("monthly_closing",{p_month:r.month,p_unit_code:u.code},units[i],today).json();
      const book=closing.live.finance;
      const p=position(r,today);
      assert.equal(p.costs,balances(book).costs);
      assert.equal(p.profit,balances(book).profit);
      assert.equal(p.margin,balances(book).margin);
      assert.equal(p.partial,r.month==="2026-12-01");
    }
  }
});

test("margem do grupo pondera as receitas e só soma resultados disponíveis",async()=>{
  const data=await dataFor();
  const [a,b]=data.units.map(unit=>unit.months.at(-1));
  Object.assign(a,{revenueCents:10000,expenseCents:7000,extraCostsCents:2000,excludedCents:1000});
  Object.assign(b,{revenueCents:90000,expenseCents:45000});
  const item=r=>position(r,today);
  const result=combined([item(a),item(b)]);
  assert.equal(item(a).margin,20);
  assert.equal(item(b).margin,50);
  assert.equal(result.profit,47000);
  assert.equal(result.margin,47);
  b.revenueCents=null;
  const pending=combined([item(a),item(b)]);
  assert.equal(pending.costs,53000);
  assert.equal(pending.revenue,null);
  assert.equal(pending.profit,null);
  assert.equal(pending.margin,null);
  b.revenueCents=0;
  assert.equal(item(b).profit,-45000);
  assert.equal(item(b).margin,null);
  assert.equal(combined([item(a),item(b)]).margin,-430);
  assert.equal(variation(0,100),-100);
  assert.equal(variation(10,0),null);
  assert.equal(variation(10,null),null);
});

test("receitas divergentes, períodos sem cobertura e exclusões inválidas não geram lucro",async()=>{
  const [a,b]=(await dataFor()).units.map(u=>u.months.at(-1));
  const item=changes=>position({...a,...changes},today);
  for (const config of [{failed:true},{incomeReview:true},{excludedCents:a.expenseCents+1},{available:false}]) {
    const p=item(config);
    assert.equal(p.profit,null);
    assert.equal(p.margin,null);
    assert.equal(p.partial,true);
    assert.equal(combined([p,position(b,today)]).profit,null);
  }
  assert.equal(item({available:false}).costs,null);
  assert.equal(item({available:false}).paid,null);
  for(const flag of [{excludedAccount:true},{partialHistory:true},{undatedCents:200}]) {
    const p=item(flag);
    assert.equal(p.partial,true);
    assert.equal(p.profit,item({}).profit);
    assert.ok(p.notes.length>0);
  }
});

test("categorias não se perdem no agrupamento e o gráfico distingue competência de caixa",async()=>{
  const data=await dataFor();
  const [a,b]=data.units.map(u=>u.months.at(-1));
  Object.assign(a,{categories:[{category:"Aluguel",cents:4200},{category:"Categoria nova",cents:200}],
    expenseCents:4400,paidCents:1000,extraCostsCents:100,excludedCents:15});
  Object.assign(b,{categories:[{category:"ALUGUEL",cents:3000},{category:"Categoria nova",cents:500}],
    expenseCents:3500,paidCents:0});
  assert.ok(dreSchema.safeParse(data).success);
  const report=statement(data.units,today);
  assert.deepEqual(report.groups.map(g=>g.values),[[4200,3000,7200],[200,500,700]]);
  assert.equal(report.positions[2].costs,7985);
  const values=(metric,category)=>seriesFor(data.units,today,metric,3,category).map(s=>{
    assert.equal(s.points.length,3);
    return s.points.at(-1).value;
  });
  assert.deepEqual(values("costs"),[4485,3500]);
  assert.deepEqual(values("paid"),[1000,0]);
  assert.deepEqual(values("costs","Categoria nova"),[200,500]);
  assert.deepEqual(values("costs","Aluguel"),[4200,0]);
  b.available=false;
  assert.deepEqual(values("costs","Aluguel"),[4200,null]);
  assert.equal(statement(data.units,today).groups[0].values[2],null);
});

test("consulta recusa duplicidade de unidade, quebra de sequência e soma incompatível",async()=>{
  const good=await dataFor();
  for (const corrupt of [
    data=>{data.units[1]=data.units[0];},
    data=>{data.units[0].months.pop();},
    data=>{data.units[0].months.reverse();},
    data=>{data.units[0].months[0].expenseCents++;},
    data=>{data.units[0].months[0].throughDay="2026-02-28";},
    data=>{data.units[1].months[1].revenueCents=-1;},
  ]) {
    const sample=structuredClone(good);
    corrupt(sample);
    assert.equal(dreSchema.safeParse(sample).success,false);
  }
});

test("PDF respeita escopo e indica pendências e simulação",async()=>{
  const data=await dataFor("2026-12-01");
  const r=data.units[1].months.at(-1);
  r.revenueCents=null;
  r.undatedCents=415;
  const pdf=drePdf(data,data.units,6,true);
  assert.match(pdf.title,/BETA.*fictícios/);
  assert.match(pdf.subtitle,/4,15 pagos sem competência/);
  assert.equal(pdf.rows.find(row=>row[0]==="Resultado líquido").at(-1),"Pendente");
  assert.equal(pdf.supplement.rows.length,18);
  const individual=drePdf(data,[data.units[1]],3,false);
  assert.deepEqual(individual.columns,["Indicador","Salto de Pirapora"]);
  assert.doesNotMatch(JSON.stringify(individual),/Sorocaba|BETA|Consolidado/);
  assert.equal(individual.supplement.rows.length,9);
  assert.ok(individual.rows.every(r=>r.length===2));
});
