import { test } from "node:test";
import assert from "node:assert/strict";
import { handleSaltoJob, handleSorocabaJob, runSaltoBatch, runSorocabaBatch, signInSorocaba } from "../lib/sorocaba-worker.mjs";
import { spDay } from "../lib/payables.ts";
import { claimsMatch, rpcFor } from "../supabase/functions/sorocaba-xlsx-worker/policy.ts";

const ticket="a".repeat(64), token="b".repeat(64), auth="Bearer "+token;
const env={ VERCEL_ENV:"production", LYVRA_SOROCABA_XLSX_USER:"teste",LYVRA_SOROCABA_XLSX_PASSWORD:"teste-local" };
const saltoEnv={...env, LYVRA_SALTO_XLSX_USER:"teste-b",LYVRA_SALTO_XLSX_PASSWORD:"exemplo-b",
  LYVRA_SALTO_XLSX_TITLE:"CLINICORP - TESTE DE UNIDADE B"};
function fake({day=spDay(),probe,accept=true,unit="sorocaba"}={}) {
  const events=[];
  const rpc=async (name,args)=>{
    events.push([name,args]);
    if (name===`claim_${unit}_xlsx`) return {ticket,day,probe};
    if (name===`finish_${unit}_xlsx`) return accept;
    assert.fail("RPC inesperada.");
  };
  return {events,rpc};
}

test("a identidade é da implantação de produção do LYVRA e só permite duas operações por unidade",()=>{
  const claims={owner_id:"team_VmkAxaV7wnh3QQRCAv0lmQ8m",owner:"cczone",project:"lyvra-financeiro",
    environment:"production",project_id:"prj_test"};
  assert.ok(claimsMatch(claims));
  for (const key of Object.keys(claims)) assert.equal(claimsMatch({...claims,[key]:"preview"}),false);
  for (const unit of ["sorocaba","salto"]) {
    const name=`claim_${unit}_xlsx`, args={p_token:token};
    assert.equal(rpcFor({name,args}),name);
    const finish=`finish_${unit}_xlsx`;
    assert.equal(rpcFor({name:finish,args:{p_ticket:ticket,p_result:{error:"wrong_unit"}}}),finish);
    for (const body of [null,{}, {name,args:{...args,unit:"salto"}},{name,args:{p_token:"123"}},{name:finish,args},
      {name:"accounts_payable",args},{name:"claim_outra_xlsx",args},{name:finish,args:{p_ticket:ticket,p_result:[]}}])
      assert.equal(rpcFor(body),null);
  }
});

test("cada rota escolhe exclusivamente sua conta e seu par de operações",async t=>{
  const sample={items:[{account:"Exemplo"}]};
  const run=t.mock.fn(async()=>sample);
  for (const [unit,handler,account] of [
    ["salto",handleSaltoJob,{user:"teste-b",password:"exemplo-b",title:saltoEnv.LYVRA_SALTO_XLSX_TITLE}],
    ["sorocaba",handleSorocabaJob,{user:"teste",password:"teste-local"}],
  ]) {
    const {events,rpc}=fake({unit});
    assert.equal(await handler(auth,rpc,saltoEnv,run),204);
    assert.deepEqual(run.mock.calls.at(-1).arguments,[account,spDay()]);
    assert.deepEqual(events,[[`claim_${unit}_xlsx`,{p_token:token}],
      [`finish_${unit}_xlsx`,{p_ticket:ticket,p_result:sample}]]);
  }
  assert.equal(run.mock.callCount(),2);
});

test("Salto não usa o acesso de Sorocaba quando faltam variáveis ou o título está incorreto",async t=>{
  const run=t.mock.fn();
  for (const [config,error] of [
    [env,"credentials_missing"],
    [{...saltoEnv,LYVRA_SALTO_XLSX_USER:" "},"credentials_missing"],
    [{...saltoEnv,LYVRA_SALTO_XLSX_PASSWORD:""},"credentials_missing"],
    [{...saltoEnv,LYVRA_SALTO_XLSX_TITLE:" "},"credentials_missing"],
    [{...saltoEnv,LYVRA_SALTO_XLSX_TITLE:"CLINICORP"},"wrong_unit"],
    [{...saltoEnv,LYVRA_SALTO_XLSX_TITLE:"CLINICORP - CASAL ODONTO SO"},"wrong_unit"],
    [{...saltoEnv,LYVRA_SALTO_XLSX_TITLE:" clinicorp - CASAL  ODONTO SO "},"wrong_unit"],
  ]) {
    const {rpc,events}=fake({unit:"salto"});
    assert.equal(await handleSaltoJob(auth,rpc,config,run),424);
    assert.deepEqual(events[1],["finish_salto_xlsx",{p_ticket:ticket,p_result:{error}}]);
    const diag=fake({unit:"salto",probe:true});
    assert.equal(await handleSaltoJob(auth,diag.rpc,config,run,async()=>true),204);
    assert.deepEqual(diag.events[1],["finish_salto_xlsx",{p_ticket:ticket,p_result:{probe:"credentials_missing"}}]);
  }
  const launch=t.mock.fn();
  assert.deepEqual(await runSaltoBatch({title:"CLINICORP - CASAL ODONTO SO"},spDay(),launch),{error:"wrong_unit"});
  assert.equal(launch.mock.callCount(),0);
  assert.equal(run.mock.callCount(),0);
});

test("Salto exige produção e autorização própria, e o diagnóstico não abre o Clinicorp",async t=>{
  const run=t.mock.fn(), {events,rpc}=fake({unit:"salto",probe:true});
  assert.equal(await handleSaltoJob(null,rpc,saltoEnv,run),401);
  assert.equal(await handleSaltoJob(auth,rpc,{...saltoEnv,VERCEL_ENV:"preview"},run),404);
  assert.equal(events.length,0);
  assert.equal(await handleSaltoJob(auth,async()=>null,saltoEnv,run),403);
  assert.equal(await handleSaltoJob(auth,rpc,saltoEnv,run,async()=>true),204);
  assert.deepEqual(events,[["claim_salto_xlsx",{p_token:token}],
    ["finish_salto_xlsx",{p_ticket:ticket,p_result:{probe:"ready"}}]]);
  assert.equal(run.mock.callCount(),0);
});

test("requisições sem autorização, da prévia ou sem reserva não abrem o navegador",async t=>{
  const run=t.mock.fn(), {events,rpc}=fake();
  for (const value of [null,"",token,"Bearer teste",auth+"0"])
    assert.equal(await handleSorocabaJob(value,rpc,env,run),401);
  assert.equal(await handleSorocabaJob(auth,rpc,{...env,VERCEL_ENV:"preview"},run),404);
  assert.equal(events.length,0);
  assert.equal(await handleSorocabaJob(auth,async()=>null,env,run),403);
  assert.equal(run.mock.callCount(),0);
});

test("a execução usa o dia reservado, devolve o lote só ao banco e consome o segundo ticket",async()=>{
  const {events,rpc}=fake({probe:false});
  const sample={items:[],paidCount:1};
  const run=async(account,day)=>{assert.equal(day,spDay());assert.equal(account.user,"teste");return sample;};
  assert.equal(await handleSorocabaJob(auth,rpc,env,run),204);
  assert.deepEqual(events,[["claim_sorocaba_xlsx",{p_token:token}],
    ["finish_sorocaba_xlsx",{p_ticket:ticket,p_result:sample}]]);
  assert.equal(await handleSorocabaJob(auth,fake({accept:false}).rpc,env,run),409);
});

test("uma queda ao salvar repete apenas a conclusão com o mesmo ticket",async t=>{
  const run=t.mock.fn(async()=>({items:[{account:"Exemplo"}]}));
  const {rpc}=fake(), events=[];
  const interrupted=async(name,args)=>{
    events.push([name,args]);
    if (events.length===2) throw Object.assign(new Error("unavailable"),{status:503});
    return rpc(name,args);
  };
  assert.equal(await handleSorocabaJob(auth,interrupted,env,run),204);
  assert.equal(run.mock.callCount(),1);
  assert.deepEqual(events.map(([name])=>name),["claim_sorocaba_xlsx","finish_sorocaba_xlsx","finish_sorocaba_xlsx"]);
  assert.deepEqual(events[1],events[2]);
  assert.equal(events[2][1].p_ticket,ticket);
});

test("erro persistente ao salvar tem limite e uma recusa de acesso não é repetida",async t=>{
  for (const [status,count] of [[503,3],[403,1],[401,1]]) {
    const run=t.mock.fn(async()=>({error:"challenge"}));
    const finish=t.mock.fn(async()=>{throw Object.assign(new Error("unavailable"),{status});});
    const rpc=(name,args)=>name==="claim_sorocaba_xlsx" ? {ticket,day:spDay()} : finish(args);
    assert.equal(await handleSorocabaJob(auth,rpc,env,run),503);
    assert.equal(finish.mock.callCount(),count);
    assert.equal(run.mock.callCount(),1);
    for(const call of finish.mock.calls) assert.deepEqual(call.arguments,[{p_ticket:ticket,p_result:{error:"challenge"}}]);
  }
  const claim=t.mock.fn(async()=>{throw Object.assign(new Error("unavailable"),{status:503});});
  const run=t.mock.fn();
  assert.equal(await handleSorocabaJob(auth,claim,env,run),503);
  assert.equal(claim.mock.callCount(),1);
  assert.equal(run.mock.callCount(),0);
});

test("o diagnóstico informa apenas a disponibilidade, sem navegar ou abrir o financeiro",async t=>{
  const run=t.mock.fn();
  for(const [config,available,state] of [[env,true,"ready"],[{VERCEL_ENV:"production"},true,"credentials_missing"],
    [env,false,"unavailable"]]){
    const {rpc,events}=fake({probe:true});
    assert.equal(await handleSorocabaJob(auth,rpc,config,run,async()=>available),204);
    assert.deepEqual(events[1][1],{p_ticket:ticket,p_result:{probe:state}});
  }
  assert.equal(run.mock.callCount(),0);
});

test("falta de acesso, troca do dia e falhas preservam o sigilo e não repetem login",async t=>{
  const run=t.mock.fn(async()=>{throw Error("conteúdo reservado");});
  for(const [config,day,error] of [[{VERCEL_ENV:"production"},spDay(),"credentials_missing"],
    [env,"2001-12-31","timeout"],[env,spDay(),"collection_failed"]]){
    const {rpc,events}=fake({day});
    assert.equal(await handleSorocabaJob(auth,rpc,config,run),424);
    assert.deepEqual(events[1][1].p_result,{error});
  }
  assert.equal(run.mock.callCount(),1);
  assert.equal(await handleSorocabaJob(auth,async()=>{throw Error("interna");},env,run),503);
});

test("o navegador é fechado mesmo com exceção e a mensagem de origem é descartada",async t=>{
  const close=t.mock.fn(async()=>{});
  const launch=async()=>({newPage:async()=>{throw Error("dado reservado");},close});
  assert.deepEqual(await runSorocabaBatch({},spDay(),launch),{error:"collection_failed"});
  assert.equal(close.mock.callCount(),1);
});

test("o formulário é limitado à origem de Sorocaba e para em verificações adicionais",async()=>{
  const url="https://sistema.clinicorp.com/auth/login?from=%2Freports%2Ffinancial%2Faccounts-payable";
  for (const [where,challenge,code] of [[url,true,"challenge"],[url.replace("clinicorp.com","example.org"),false,"login_required"],
    [url.split("?")[0],false,"login_required"]]){
    const locator={first(){return this;},or(){return this;},waitFor:async()=>{},isVisible:async()=>challenge};
    const page={goto:async()=>{},url:()=>where,locator:()=>locator,getByRole:()=>locator};
    await assert.rejects(signInSorocaba(page,{}),{message:code});
  }
});

test("diagnóstico devolve somente um código de falha ao agendador autenticado",async()=>{
  const messages=[];
  const broken=async()=>{throw new Error("ENOENT: detalhe interno");};
  const result=await handleSorocabaJob(auth,fake({probe:true}).rpc,env,undefined,broken,v=>messages.push(v));
  assert.equal(result,204);
  assert.deepEqual(messages,["files"]);
  await handleSorocabaJob(null,fake({probe:true}).rpc,env,undefined,broken,v=>messages.push(v));
  assert.deepEqual(messages,["files"]);
});

test("retomada da gravação reutiliza o mesmo ticket sem repetir o acesso ao Clinicorp",async t=>{
  const run=t.mock.fn(async()=>({items:[{account:"Sintética"}]}));
  const attempts=[];
  const rpc=async(name,args)=>{
    if(name==="claim_sorocaba_xlsx") return {ticket,day:spDay()};
    attempts.push(args);
    if(attempts.length===1) throw Object.assign(new TypeError(),{cause:{code:"ECONNRESET"}});
    if(attempts.length===2) throw Object.assign(new Error(),{status:504});
    return true;
  };
  assert.equal(await handleSorocabaJob(auth,rpc,env,run),204);
  assert.equal(run.mock.callCount(),1);
  assert.equal(attempts.length,3);
  assert.ok(attempts.every(request=>request===attempts[0] && request.p_ticket===ticket));
});
