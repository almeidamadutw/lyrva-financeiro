import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultFilters,delayDays,filterProblem,followup,followupSummary,installmentGroup,
  localDate,matchesFollowup,schedule,
} from "../lib/collection-followup.ts";

const today="2026-12-23";
const base={
  due:"2026-12-04",eligibleAt:"2026-12-09",today,eligible:true,verified:true,stage:"call",
  notice:"none",lastDay:null,reported:false,agreedAt:null,sibling:false,linked:false,
};
const plan=props=>followup({...base,...props});
const row={follow:plan({}),lastDay:"2026-12-19",lastChannel:"whatsapp",amountCents:10501,owner:"Equipe A",eligible:true};
const filter=(changes,extra={},total=120050)=>matchesFollowup({...row,...extra},{...defaultFilters,...changes},today,total);

test("a primeira abordagem respeita a liberação de três dias úteis e a data de São Paulo",()=>{
  assert.equal(delayDays("2026-12-04","2026-12-07"),3);
  assert.equal(localDate("2026-12-09T02:59:59Z"),"2026-12-08");
  assert.equal(localDate("2026-12-09T03:00:00Z"),"2026-12-09");
  const before=plan({today:"2026-12-08",eligible:false});
  assert.equal(before.dueNow,false);
  assert.equal(before.step,0);
  assert.equal(before.day,"2026-12-09");
  assert.equal(plan({today:"2026-12-09"}).step,3);
  assert.equal(plan({eligible:false}).dueNow,false);
  assert.equal(plan({verified:false}).dueNow,false);
  assert.equal(plan({verified:false}).day,null);
  assert.equal(schedule("2026-12-30","2027-01-06")[1].date,"2027-01-06");
  assert.ok(schedule("2026-12-30","2027-01-08").every(r=>r.date>="2027-01-08"));
});

test("cada faixa tem uma sugestão, sem presumir contato ou envio de AR",()=>{
  for(const [date,expected] of [["2026-12-10",3],["2026-12-11",7],["2026-12-19",15],
    ["2027-01-03",30],["2027-01-18",45],["2027-02-02",60],["2027-03-04",90],["2027-04-02",90]]) {
    const result=plan({today:date});
    assert.equal(result.step,expected);
    assert.equal(result.dueNow,true);
    assert.equal(result.planned,true);
  }
  assert.match(plan({today:"2026-12-11"}).label,/Iniciar/);
  assert.match(plan({today:"2026-12-11",lastDay:"2026-12-10"}).label,/Retomar/);
  assert.equal(plan({stage:"waiting",lastDay:today}).day,"2027-01-03");
  assert.equal(plan({stage:"waiting",lastDay:today}).dueNow,false);
  assert.match(plan({today:"2027-03-05"}).label,/jurídico/);
  assert.equal(plan({today:"2027-03-05",lastDay:"2027-03-04"}).day,null);
  assert.deepEqual([1,2,3,4,5].map(installmentGroup),["Preventiva","Intensiva · telefone",
    "Notificação e renegociação","Recuperação individual","Recuperação individual"]);
});

test("promessa ou retorno tem prioridade e situações especiais interrompem sugestões",()=>{
  const date="2026-12-24T02:30:00Z";
  const promise=plan({stage:"promise",agreedAt:date});
  assert.equal(promise.day,today);
  assert.equal(promise.dueNow,true);
  assert.equal(promise.planned,false);
  assert.match(promise.label,/Confirmar pagamento/);
  assert.equal(plan({agreedAt:"2026-12-25T13:00:00Z",stage:"waiting"}).dueNow,false);
  for(const input of [{reported:true,agreedAt:date},{linked:true},{alertError:true},{sibling:true},
    {stage:"protested",agreedAt:date},{stage:"negotiation"},
    ...["ar_pending","ar_sent","replied","protest_pending","protest_sent","protested"].map(notice=>({notice}))]) {
    const result=plan(input);
    assert.equal(result.day,null);
    assert.equal(result.planned,false);
    assert.equal(result.dueNow,false);
  }
});

test("saldo por paciente usa a dívida integral na unidade, sem aceitar parcial como total",()=>{
  assert.ok(filter({minBalance:"1.200,50",maxBalance:"1200,50"}));
  assert.ok(!filter({minBalance:"1.200,51"}));
  assert.ok(!filter({maxBalance:"200"}));
  assert.ok(filter({maxBalance:"200",balanceScope:"bill"}));
  assert.ok(!filter({minBalance:"0"},{},null));
  assert.ok(!filter({balanceScope:"bill",minBalance:"0"},{amountCents:null}));
  assert.ok(filter({},{amountCents:null},null));
  assert.ok(filter({minDays:"19",maxDays:"19",step:"15"}));
  assert.ok(!filter({minDays:"20"}));
  assert.ok(!filter({maxDays:"18"}));
  assert.ok(!filter({step:"7"}));
});

test("última cobrança, canal, responsável e próxima ação aceitam limites inclusivos e ausências",()=>{
  assert.ok(filter({lastFrom:row.lastDay,lastTo:row.lastDay,channel:"whatsapp",owner:"Equipe A",
    nextStatus:"late",nextTo:"2026-12-19",nextFrom:"2026-12-19"}));
  for(const f of [{lastStatus:"no"},{lastFrom:today},{channel:"call"},{owner:"Equipe B"},
    {nextStatus:"future"},{nextStatus:"today"},{nextFrom:today},{nextStatus:"none"}]) assert.ok(!filter(f));
  assert.ok(filter({lastStatus:"no",nextStatus:"none"},{lastDay:null,follow:plan({reported:true})}));
  assert.ok(!filter({lastStatus:"no"},{eligible:false,lastDay:null}));
  assert.ok(!filter({nextFrom:today},{follow:plan({reported:true})}));
  assert.ok(filter({nextStatus:"today"},{follow:plan({agreedAt:today})}));
  assert.ok(filter({nextStatus:"due"}));
  assert.ok(filter({nextStatus:"future"},{follow:plan({lastDay:today})}));
});

test("filtros inválidos são sinalizados e o relatório identifica a seleção",()=>{
  for(const f of [{minDays:"-1"},{minDays:"10",maxDays:"9"},{minBalance:"1,321"},
    {minBalance:"500",maxBalance:"499"},{lastFrom:today,lastTo:"2025-12-24"},
    {nextFrom:today,nextTo:"2026-12-21"}]) assert.ok(filterProblem({...defaultFilters,...f}));
  assert.equal(filterProblem(defaultFilters),"");
  assert.deepEqual(followupSummary(defaultFilters),[]);
  const labels=followupSummary({...defaultFilters,minBalance:"100",step:"60",owner:"Equipe A",channel:"email",nextFrom:today}).join(" ");
  for (const re of [/D\+60/,/Equipe A/,/paciente na unidade/,/E-mail/,/23\/12\/2026/]) assert.match(labels,re);
});
