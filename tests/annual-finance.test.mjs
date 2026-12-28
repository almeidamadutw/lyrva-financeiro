import assert from "node:assert/strict";
import test from "node:test";

import { createMonthlyBeta } from "../lib/supabase/monthly-beta.ts";
import { annualArrearsBeta } from "../lib/supabase/arrears-beta.ts";
import { annualPdf, annualSummary, readAnnual, trendFor } from "../lib/annual-finance.ts";
import { arrearsKeys, arrearsReport, arrearsSummary, arrearsTrend, readArrears } from "../lib/annual-arrears.ts";

const units=[{code:"sorocaba",id:1},{code:"salto_de_pirapora",id:2}];
const today="2027-04-12";
const stamp="2027-04-12T14:00:00.000Z";
const end="2027-04-01";
const results=async()=>createMonthlyBeta(stamp,units)("monthly_dre",{p_month:end},undefined,today).json();
const arrears=async()=>annualArrearsBeta(2027,today).json();

test("Painel anual começa em janeiro, sem carregar meses do ano anterior nem projetar o futuro",async()=>{
  const source=await results();
  assert.equal(source.units[0].months[0].month,"2026-05-01");
  const year=readAnnual(source,end,"todas");
  const panel=annualSummary(year);
  assert.deepEqual(panel.months,["2027-01-01","2027-02-01","2027-03-01",end]);
  assert.equal(panel.sections.length,3);
  assert.ok(panel.current);
  assert.match(panel.period,/12\/04\/2027/);
  const q1=annualSummary(year,"2027-03-01");
  assert.equal(q1.months.length,3);
  assert.equal(q1.current,false);
  assert.equal(q1.sections[2].totals.cash,q1.sections[0].totals.cash+q1.sections[1].totals.cash);
  assert.throws(()=>annualSummary(year,"2026-12-01"));
  assert.throws(()=>annualSummary(year,"2027-05-01"));
  assert.equal(readAnnual(source,"2027-03-01","todas"),null);
  assert.equal(readAnnual(source,end,"outra"),null);
  source.units[0].months.pop();
  assert.equal(readAnnual(source,end,"sorocaba"),null);
});

test("Resultado anual usa a margem ponderada e separa recebimentos da receita reconhecida",async()=>{
  const source=await results();
  const [a,b]=source.units.map(u=>u.months.at(-4));
  Object.assign(a,{revenueCents:10000,revenueSource:"manual",excludedCents:0,extraCostsCents:0,
    categories:[{category:"Teste",cents:8000}],expenseCents:8000,receivedCents:9100,paidCents:1200});
  Object.assign(b,{revenueCents:90000,excludedCents:0,extraCostsCents:0,
    categories:[{category:"Teste",cents:45000}],expenseCents:45000,receivedCents:1800,paidCents:1200});
  const year=readAnnual(source,end,"todas");
  const jan=annualSummary(year,"2027-01-01");
  assert.equal(jan.sections[0].totals.margin,20);
  assert.equal(jan.sections[1].totals.margin,50);
  assert.equal(jan.sections[2].totals.margin,47);
  assert.equal(jan.sections[2].totals.cash,8500);
  assert.equal(jan.sections[2].totals.profit,47000);
  assert.match(jan.issues[0].note,/ajustada/);
  const yearToDate=annualSummary(year);
  const {profit,revenue,margin}=yearToDate.sections[2].totals;
  assert.equal(margin,100*profit/revenue);
  const cumulative=trendFor(yearToDate,"margin",true,true);
  assert.equal(cumulative.length,1);
  assert.equal(cumulative[0].points[0].value,47);
  assert.equal(cumulative[0].points.at(-1).value,margin);
  assert.equal(trendFor(yearToDate,"margin",false,false).length,2);
});

test("Pendências bloqueiam só os indicadores afetados e nunca entram no consolidado como zero",async()=>{
  const source=await results();
  const row=source.units[1].months.at(-3);
  Object.assign(row,{revenueCents:null,revenueIssue:"empty",revenueSource:"pending"});
  const year=annualSummary(readAnnual(source,end,"todas"));
  assert.notEqual(year.sections[0].totals.profit,null);
  assert.equal(year.sections[2].totals.profit,null);
  assert.equal(year.sections[2].totals.margin,null);
  assert.equal(year.sections[2].totals.revenue,null);
  assert.notEqual(year.sections[2].totals.cash,null);
  assert.notEqual(year.sections[2].totals.costs,null);
  assert.deepEqual(trendFor(year,"profit",true,true)[0].points.map(p=>p.value===null),[false,true,true,true]);
  assert.deepEqual(trendFor(year,"profit",false,true)[0].points.map(p=>p.value===null),[false,true,false,false]);
  Object.assign(row,{revenueCents:0,revenueSource:"manual",revenueIssue:null});
  const zero=annualSummary(readAnnual(source,end,"salto"));
  assert.equal(zero.sections[0].values[1].margin,null);
  assert.equal(zero.sections[0].values[1].profit,-row.expenseCents);
  row.failed=true;
  row.incomeReview=true;
  const failed=annualSummary(readAnnual(source,end,"salto"));
  assert.equal(failed.sections[0].totals.cash,null);
  assert.equal(failed.sections[0].totals.profit,null);
  assert.match(failed.issues[0].note,/divergentes/);
});

test("Relatórios e filtros de unidade respeitam escopo e meses selecionados",async()=>{
  const dre=await results(), debt=await arrears();
  const panel=annualSummary(readAnnual(dre,end,"salto"),"2027-03-01");
  const collection=arrearsSummary(readArrears(debt,2027,"salto"),2,3);
  for(const report of [annualPdf(panel,true),arrearsReport(collection,true)]) {
    assert.match(report.title,/BETA/);
    const serialized=JSON.stringify(report);
    assert.doesNotMatch(serialized,/Sorocaba|Consolidado/);
    assert.match(serialized,/Salto de Pirapora/);
    assert.doesNotMatch(JSON.stringify([report.rows,report.supplement?.rows]),/04\/2027/);
    assert.ok([...report.rows,...(report.supplement?.rows||[])].every(r=>r.length===report.columns.length));
    assert.equal(report.columns.length,report.columnWeights.length);
  }
  dre.units.pop();
  debt.units.pop();
  assert.equal(readAnnual(dre,end,"salto"),null);
  assert.equal(readArrears(debt,2027,"salto"),null);
  assert.equal(annualSummary(readAnnual(dre,end,"todas")).sections.length,1);
  assert.equal(arrearsSummary(readArrears(debt,2027,"todas")).sections.length,1);
});

test("Carteira usa abertura e fechamento das pontas, e soma apenas fluxos entre meses",async()=>{
  const year=readArrears(await arrears(),2027,"todas");
  const summary=arrearsSummary(year,2,12);
  assert.equal(summary.sections.length,3);
  for(const section of summary.sections){
    assert.equal(section.actual.length,3);
    assert.equal(section.rows.length,11);
    const {openingCents,newCents,recoveredCents,renegotiatedCents,discountCents,cancelledCents,adjustmentCents,closingCents}=section.total;
    assert.equal(openingCents,section.rows[0].openingCents);
    assert.equal(closingCents,section.rows[2].closingCents);
    assert.equal(closingCents,openingCents+newCents-recoveredCents-renegotiatedCents-discountCents-cancelledCents+adjustmentCents);
    assert.equal(recoveredCents,section.actual.reduce((s,r)=>s+r.recoveredCents,0));
    assert.equal(section.rows[1].openingCents,section.rows[0].closingCents);
  }
  const [a,b,c]=summary.sections;
  for(const k of arrearsKeys)assert.equal(c.total[k],a.total[k]+b.total[k]);
  assert.equal(arrearsTrend(summary,"recoveredCents",true)[0].points.length,3);
  assert.throws(()=>arrearsSummary(year,6,5));
});

test("Recusa quebra de continuidade, diferenças no saldo, duplicidade de unidade e valores futuros",async()=>{
  const base=await arrears();
  for(const mutate of [
    d=>d.units[0].months[0].closingCents++,
    d=>{d.units[0].months[0].newCents++;d.units[0].months[0].closingCents++;},
    d=>{d.units[0].months[0].month="2026-01-01";},
    d=>{d.units[1]=d.units[0];},
    d=>{d.units[0].months.at(-1).openingCents=0;},
    d=>{d.units[0].months.pop();},
  ]){
    const data=structuredClone(base);
    mutate(data);
    assert.equal(readArrears(data,2027,"todas"),null);
  }
  assert.equal(readArrears(base,2026,"todas"),null);
});

test("Posições mensais em falta e primeira observação não inventam entradas nem saldos",async()=>{
  const source=await arrears();
  const months=source.units[0].months;
  const empty=months.at(-1);
  months[0]={...empty,month:"2027-01-01",state:"missing",warning:"Sem leitura."};
  months[1]={...empty,month:"2027-02-01",state:"partial",asOf:stamp,unverified:2,closingCents:months[1].closingCents};
  const panel=arrearsSummary(readArrears(source,2027,"todas"));
  const combined=panel.sections[2];
  assert.equal(combined.rows[0].openingCents,null);
  assert.equal(combined.rows[1].recoveredCents,null);
  assert.ok(combined.rows[1].closingCents>0);
  assert.equal(combined.total.recoveredCents,null);
  assert.equal(combined.total.openingCents,null);
  assert.ok(combined.total.closingCents>0);
  assert.ok(panel.warnings.length>=2);
  const future=arrearsSummary(readArrears(await annualArrearsBeta(2027,"2026-12-28").json(),2027,"todas"));
  assert.equal(future.future,true);
  assert.equal(future.hasData,false);
  assert.ok(future.sections.every(s=>arrearsKeys.every(k=>s.total[k]===null)));
});

test("Descarta valores que fariam o acumulado perder precisão em centavos",async()=>{
  const dre=await results(),debt=await arrears();
  dre.units[0].months.at(-2).receivedCents=Number.MAX_SAFE_INTEGER;
  assert.equal(readAnnual(dre,end,"todas"),null);
  const row=debt.units[0].months[0];
  row.newCents=Number.MAX_SAFE_INTEGER;
  row.adjustmentCents=row.closingCents-row.openingCents+row.recoveredCents+row.renegotiatedCents
    +row.discountCents+row.cancelledCents-row.newCents;
  assert.equal(readArrears(debt,2027,"todas"),null);
});

test("O saldo de dezembro serve de abertura para janeiro e os meses futuros não entram no total",async()=>{
  const closing=readArrears(await annualArrearsBeta(2026,today).json(),2026,"todas");
  const next=readArrears(await arrears(),2027,"todas");
  const a=arrearsSummary(closing,12,12),b=arrearsSummary(next);
  for(const [index,section] of b.sections.entries()){
    assert.equal(section.total.openingCents,a.sections[index].total.closingCents);
    assert.equal(section.total.closingCents,section.rows[3].closingCents);
    assert.ok(section.rows.slice(4).every(m=>m.state==="future"));
  }
});
