import assert from "node:assert/strict";
import test from "node:test";
import { collectSorocabaReport } from "../lib/clinicorp-payables-browser.mjs";

const today="2028-02-29", period="01/02/2028 — 29/02/2028";
const origin="https://sistema.clinicorp.com";
const report=origin+"/reports/financial/accounts-payable";
const list="Listar", xlsx="Exportar para XLSX";
const header=new Uint8Array([80,75,3,4,...Array(20).fill(0)]);
const collect=page=>collectSorocabaReport(page,today);
const rejected=(promise,message)=>assert.rejects(promise,{message});

function setup(t){
  // Dia 1º em UTC ainda corresponde a 29/02 em Sorocaba.
  t.mock.timers.enable({apis:["Date"],now:new Date("2028-03-01T02:59:59Z")});
}

function mockPage(changes={}){
  const state={
    current:"about:blank",target:report,title:"CLINICORP - CASAL ODONTO SO",
    controls:{"Situação":"Todos","Fornecedor":"Todos","Tipo":"Todas",
      "Classificação":"Todas","Categoria":"Todas"},
    period,clicks:[],source:"blob:"+origin+"/download",filename:"contas.xlsx",
    status:200,chunks:[header.subarray(0,2),header.subarray(2)],deleted:false,...changes,
  };
  const page={
    url:()=>state.current,
    goto:async url=>{
      assert.equal(url,report);
      state.current=state.target;
      return {ok:()=>state.status===200,status:()=>state.status};
    },
    title:async()=>state.title,
    getByRole:(kind,{name,exact})=>{
      assert.equal(exact,true);
      return {
        or(){return this;},first(){return this;},waitFor:async()=>{},
        async isVisible(){
          if(kind==="heading") return name==="Contas a Pagar";
          if(kind==="combobox") return Object.hasOwn(state.controls,name);
          return kind==="button" && (name===state.period || name===list ||
            (name===xlsx && (state.clicks.includes(list) || state.stale)) ||
            (name==="Entrar" && state.login));
        },
        innerText:async()=>state.controls[name],
        async click(){
          state.clicks.push(name);
          if(name===list) state.afterList?.(state);
          if(name===xlsx) state.afterExport?.(state);
        },
      };
    },
    waitForEvent:async event=>{
      assert.equal(event,"download");
      if(state.timeout) throw new Error("Dados que não podem aparecer no erro do robô.");
      return {
        page:()=>state.otherPage?{}:page,url:()=>state.source,suggestedFilename:()=>state.filename,
        createReadStream:async()=>state.chunks,
        cancel:async()=>{},delete:async()=>{state.deleted=true;},
      };
    },
  };
  return {page,state};
}

test("coleta uma única vez o mês inteiro de São Paulo e descarta o anexo temporário",async t=>{
  setup(t);
  const {page,state}=mockPage();
  const running=collect(page);
  await rejected(collect(page),"report_unavailable");
  assert.deepEqual(await running,{bytes:header,from:"2028-02-01",to:"2028-02-29"});
  assert.deepEqual(state.clicks,[list,xlsx]);
  assert.equal(state.deleted,true);
});

test("datas antigas, inválidas e horário UTC adiantado não iniciam navegação",async t=>{
  setup(t);
  const {page,state}=mockPage();
  for(const date of ["2028-02-30","2028-02-28","2028-03-01","29/02/2028","",null]){
    await rejected(collectSorocabaReport(page,date),"invalid_date");
  }
  assert.equal(state.current,"about:blank");
  assert.deepEqual(state.clicks,[]);
});

test("bloqueia tela ou sessão divergente antes de qualquer clique",async t=>{
  setup(t);
  for(const [changes,error] of [
    [{current:"https://externo.invalid/"},"wrong_origin"],
    [{target:origin+".invalid/reports/financial/accounts-payable"},"wrong_origin"],
    [{target:report+"?unidade=salto"},"wrong_origin"],
    [{target:origin+"/login"},"login_required"],[{login:true},"login_required"],
    [{status:401},"login_required"],[{status:503},"report_unavailable"],
    [{title:"CLINICORP - CASAL ODONTO SALTO"},"wrong_unit"],
    [{period:"01/02/2028 — 28/02/2028"},"wrong_period"],
    [{stale:true},"report_unavailable"],
  ]){
    const {page,state}=mockPage(changes);
    await rejected(collect(page),error);
    assert.deepEqual(state.clicks,[]);
  }
});

test("cada filtro é obrigatório antes de listar e novamente antes de exportar",async t=>{
  setup(t);
  const partial=mockPage();
  partial.state.controls["Situação"]="Contas pagas";
  await rejected(collect(partial.page),"wrong_filters");
  assert.deepEqual(partial.state.clicks,[]);
  for(const control of ["Situação","Fornecedor","Tipo","Classificação","Categoria"]){
    const {page,state}=mockPage();
    delete state.controls[control];
    await rejected(collect(page),"wrong_filters");
    assert.deepEqual(state.clicks,[]);
    const changed=mockPage({afterList:s=>{s.controls[control]="Outro";}});
    await rejected(collect(changed.page),"wrong_filters");
    assert.deepEqual(changed.state.clicks,[list]);
  }
});

test("o filtro padrão não autoriza corrigir fornecedor, período ou unidade",async t=>{
  setup(t);
  for(const [changes,reason] of [
    [{title:"SALTO"},"wrong_unit"],[{period:"Outro"},"wrong_period"],[{},"wrong_filters"],
  ]){
    const {page,state}=mockPage(changes);
    state.controls["Situação"]="Contas a Pagar";
    if(reason==="wrong_filters") state.controls["Fornecedor"]="Apenas um";
    await rejected(collect(page),reason);
    assert.deepEqual(state.clicks,[]);
  }
});

test("revalida escopo e dia durante a coleta sem repetir a exportação",async t=>{
  setup(t);
  for(const [changes,error,clicks] of [
    [{afterList:s=>{s.current=origin+"/auth/login";}},"login_required",[list]],
    [{afterList:s=>{s.title="OUTRA";}},"wrong_unit",[list]],
    [{afterExport:s=>{s.current="https://externo.invalid";}},"wrong_origin",[list,xlsx]],
    [{afterExport:s=>{s.period="Outro";}},"wrong_period",[list,xlsx]],
    [{afterList:()=>t.mock.timers.tick(1000)},"invalid_date",[list]],
  ]){
    const {page,state}=mockPage(changes);
    await rejected(collect(page),error);
    assert.deepEqual(state.clicks,clicks);
    assert.equal(state.deleted,clicks.length===2);
  }
});

test("valida origem, extensão, assinatura e limite cumulativo de 2 MiB, sempre limpando o anexo",async t=>{
  setup(t);
  const limit=2*1024*1024;
  for(const [changes,error] of [
    [{source:"https://externo.invalid/contas.xlsx"},"wrong_origin"],
    [{source:"blob:https://externo.invalid/123"},"wrong_origin"],
    [{otherPage:true},"wrong_origin"],
    [{filename:"contas.xlsx.exe"},"invalid_xlsx"],
    [{chunks:null},"download_failed"],[{chunks:[new Uint8Array(64)]},"invalid_xlsx"],
    [{chunks:[header,new Uint8Array(limit-header.length+1)]},"too_large"],
  ]){
    const {page,state}=mockPage(changes);
    await rejected(collect(page),error);
    assert.deepEqual(state.clicks,[list,xlsx]);
    assert.equal(state.deleted,true);
  }
  const {page}=mockPage({chunks:[header,new Uint8Array(limit-header.length)]});
  assert.equal((await collect(page)).bytes.length,limit);
});

test("um erro do navegador não revela dados e não dispara outro clique",async t=>{
  setup(t);
  const {page,state}=mockPage({timeout:true});
  await rejected(collect(page),"download_failed");
  assert.deepEqual(state.clicks,[list,xlsx]);
});
