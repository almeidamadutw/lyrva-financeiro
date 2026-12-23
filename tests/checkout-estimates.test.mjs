import {test} from "node:test";
import assert from "node:assert/strict";
import {approvedEstimates, retrySeconds} from "../supabase/functions/clinicorp-checkout-sync/estimates.mjs";

const month = {business:"1",start:"2026-11-01",end:"2026-11-30"};
const row = {BusinessId:1, PatientId:"9007199254740993", TreatmentId:3, id:4, Status:"APPROVED",
  ApprovedDate:"2026-12-01T01:00:00Z", Amount:100.19, Notes:"  Conferir entrada.  ",
  PatientName:"Pessoa fictícia", PatientMobilePhone:"não importar", ProcedureList:[{Notes:"não importar"}]};

test("checkout utiliza a observação do orçamento e a data local de aprovação", () => {
  assert.deepEqual(approvedEstimates([row],month), [{business:"1",patient:"9007199254740993",treatment:"3",
    plan:"4",approved:"2026-11-30",cents:10019,notes:"Conferir entrada.",name:"Pessoa fictícia"}]);
  for (const Notes of [undefined,null,"   "]) assert.equal(approvedEstimates([{...row,Notes}],month)[0].notes,null);
});
test("uma falha de escopo interrompe a janela inteira", () => {
  for (const change of [{BusinessId:2},{Status:"OPEN"},{Amount:null},{Amount:-5},{id:0},
    {PatientId:9007199254740992},{ApprovedDate:"2026-12-03"},{Notes:{}}]) {
    assert.throws(()=>approvedEstimates([row,{...row,TreatmentId:5,...change}],month));
  }
  assert.throws(()=>approvedEstimates([row,row],month));
  assert.throws(()=>approvedEstimates({data:[],has_more:true},month));
});
test("respeita o tempo de espera da API",()=>{
  assert.equal(retrySeconds("240"),240);
  assert.equal(retrySeconds("Tue, 01 Dec 2026 12:15:00 GMT",Date.parse("2026-12-01T12:00:00Z")),900);
  assert.equal(retrySeconds(null),600);
});
