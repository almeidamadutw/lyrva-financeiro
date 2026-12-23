import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { createBetaFetch } from "../lib/supabase/support-beta.ts";
import { calendarSchema, calendarTotals, dayLabel, formatRate, goalRows, goalsSchema, rate, selectRoutines, spToday, status } from "../lib/finance-routines.ts";
import { createRoutinesBeta } from "../lib/supabase/routines-beta.ts";

test("progresso usa só os prazos decorridos e guarda a reabertura", async ()=>{
  const read=createRoutinesBeta();
  const request={p_month:"2026-12-01",p_unit_code:"sorocaba"};
  const day="2026-12-24";
  const event={day:"2026-12-23",key:"collections",done:true,version:0};
  const change=async p_change=>calendarSchema.parse(await read({...request,p_change},day).json()).units[0];
  const u=await change(event);
  assert.deepEqual(calendarTotals(u.items,day),{total:8,done:1,late:3});
  assert.equal(selectRoutines(u,"open",day).length,7);
  assert.equal(selectRoutines(u,"today",day).length,4);
  assert.equal(selectRoutines(u,"late",day).length,3);
  assert.equal(selectRoutines(u,"all",day).length,40);
  assert.equal(selectRoutines(u,"done",day).length,1);
  assert.equal(status(u.items.at(-1),day),"Agendada");
  const revised=await change({...event,version:1,done:false});
  assert.deepEqual(calendarTotals(revised.items,day),{total:8,done:0,late:4});
  assert.deepEqual(selectRoutines(revised,"history",day).map(i=>status(i,day,true)),["Reaberta","Concluída"]);
  assert.equal(dayLabel(day),"24/12/2026");
});

test("sem base não vira 100% e uma pendência não se perde no arredondamento",()=>{
  assert.equal(rate(0,0),null);
  assert.equal(formatRate(0,0),"Sem casos");
  assert.equal(formatRate(42,48),"42 de 48 · 87,5%");
  assert.equal(rate(9999,10000),99.9);
  assert.equal(rate(35,35),100);
});

test("modo beta separa calendário, metas e análises dos contatos", async ()=>{
  const api=createClient("https://beta.lyvra.invalid","beta",{
    global:{fetch:createBetaFetch()},accessToken:async()=>null,
  });
  const rpc=async (name,args)=>{
    const {data,error}=await api.rpc(name,args);
    assert.equal(error,null);return data;
  };
  const unit={p_unit_code:"salto_de_pirapora"};
  const calendar=calendarSchema.parse(await rpc("finance_routines",{...unit,p_month:spToday().slice(0,7)+"-01"}));
  assert.deepEqual(calendar.units.map(u=>u.code),[unit.p_unit_code]);
  const stats=goalsSchema.parse(await rpc("collection_goals",unit));
  assert.equal(stats.units.length,1);
  assert.deepEqual(goalRows(stats.units[0]).map(row=>row.slice(1,3)),[[29,32],[11,12],[4,4],[35,35]]);
  assert.equal(goalsSchema.safeParse({units:[{...stats.units[0],reviewed90:6}]}).success,false);
  const before=await rpc("get_collection_followup",{p_case_ids:[21]});
  assert.equal((await rpc("collection_review",{p_case_id:21,p_register:true})).history.length,1);
  assert.equal((await rpc("collection_review",{p_case_id:21})).canRegister,false);
  assert.deepEqual(await rpc("get_collection_followup",{p_case_ids:[21]}),before);
  assert.ok((await api.rpc("collection_review",{p_case_id:999999,p_register:true})).error);
});
