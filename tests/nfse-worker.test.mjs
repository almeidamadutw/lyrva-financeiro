import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { nfseAccess, runNfseBeta, runNfseJob, fiscalError } from "../lib/nfse-worker.ts";
import { wrapCredential, unwrapCredential } from "../supabase/functions/nfse-sorocaba/envelope.ts";

const native={subject:"test",sessionId:"session"};
const hub={isSupport:true,subject:native.subject};
const auth=nfseAccess("session token",native,hub);
const cert={pfx:randomBytes(300).toString("base64"),passphrase:"senha de teste"};
const connect={action:"connect",...cert,consent:true};
const snapshot={unit:"sorocaba",month:"2026-12",offset:0,issuerSuffix:"0000",expiresAt:null,
  lastSuccess:null,latest:"disconnected",connected:false,nextTry:null,total:0,
  activeCount:0,activeCents:0,matchedCount:0,items:[]};
const reserved={cnpj:"12345678000000",ticket:"a".repeat(64),nsu:10};
const expiresAt="2030-12-29T12:00:00Z";
const source={
  validate:({pfx,passphrase})=>{
    assert.equal(pfx.toString("base64"),cert.pfx);assert.equal(passphrase,cert.passphrase);
    return expiresAt;
  },
  request:async ({cnpj,nsu})=>{
    assert.equal(cnpj,reserved.cnpj);
    assert.equal(nsu,reserved.nsu);
    return {Erros:[{Codigo:"E2220"}]};
  },
};
function backend() {
  const calls=[];
  return {calls,invoke:async (name,args)=>{
    calls.push([name,args]);
    if (name==="reserve") return reserved;
    if (name==="claim") return {...reserved,credential:cert};
    if (name==="read") return {...snapshot,connected:true,latest:"success",expiresAt};
    return {ok:true};
  }};
}

test("a rota exige suporte verificado e nunca aceita trocar CNPJ, unidade, NSU ou agendamento", async()=>{
  for(const identity of [null,{...hub,isSupport:"true"},{...hub,subject:"other"},{...hub,isSupport:false}])
    assert.throws(()=>nfseAccess("token",native,identity),{message:"forbidden"});
  assert.match(auth.token,/^[a-f0-9]{64}$/);
  const {calls,invoke}=backend();
  for (const input of [{...connect,consent:false},{...connect,cnpj:"x"},{...connect,nsu:0},
    {action:"read",unit:"salto"},{action:"read",offset:1},{action:"read",month:"2026-13"},
    {action:"disconnect",session:"other"},{action:"claim"},null])
    await assert.rejects(runNfseBeta(input,auth,invoke,source),{message:"bad_request"});
  for (const token of [null,"Bearer no","abc"]) await assert.rejects(runNfseJob(token,invoke,source),{message:"forbidden"});
  assert.equal(calls.length,0);
});

test("só a primeira consulta confirmada guarda a credencial, sem expor o PFX ou o cursor na tela",async()=>{
  const {calls,invoke}=backend();
  const page=await runNfseBeta(connect,auth,invoke,source);
  assert.deepEqual(calls.map(c=>c[0]),["reserve","finish","read"]);
  assert.deepEqual(calls[0][1],auth);
  assert.deepEqual(calls[1][1].credential,cert);
  assert.equal(calls[1][1].batch.lastNsu,10);
  assert.deepEqual(page,{...snapshot,connected:true,latest:"success",expiresAt});
  await assert.rejects(runNfseBeta({action:"read"},auth,async()=>({...snapshot,credential:cert}),source));
  await runNfseBeta({action:"disconnect"},auth,invoke,source);
  assert.deepEqual(calls.slice(-2).map(c=>c[0]),["disconnect","read"]);
});

test("o servidor agendado recebe a credencial apenas na reserva e não a devolve ao finalizar",async()=>{
  const {calls,invoke}=backend();
  const token="f".repeat(64);
  await runNfseJob("Bearer "+token,invoke,source);
  assert.deepEqual(calls,[["claim",{token}],["finish",{ticket:reserved.ticket,
    batch:{scanned:0,lastNsu:10,invoices:[],events:[]}}]]);
});

test("erro de senha, lote parcial inválido ou falha de rede não gravam credencial nem expõem dados",async()=>{
  for(const [reason,provider] of [["certificate",{...source,validate:()=>{throw Error("certificate");}}],
    ["unavailable",{...source,request:async()=>{throw Error(cert.passphrase);}}],
    ["invalid_response",{...source,request:async()=>({LoteDFe:[{}]})}]]){
    const {calls,invoke}=backend();
    await assert.rejects(runNfseBeta(connect,auth,invoke,provider),{message:reason});
    assert.deepEqual(calls,[["reserve",auth],["finish",{...auth,ticket:reserved.ticket,error:reason}]]);
  }
  assert.equal(fiscalError(Error(cert.passphrase)),"unavailable");
});

test("o conteúdo enviado ao cofre é protegido e apenas o serviço pode recuperá-lo",()=>{
  const key=randomBytes(40).toString("hex");
  const box=wrapCredential(cert,key);
  assert.equal(box.includes(cert.pfx),false);
  assert.deepEqual(unwrapCredential(box,key),cert);
  assert.throws(()=>unwrapCredential(box,randomBytes(40).toString("hex")));
});
