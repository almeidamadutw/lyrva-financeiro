// Teste isolado, com Playwright e @sparticuz/chromium do ambiente de QA.
// Ex.: LYVRA_BROWSER_QA=../qa node tests/run-clinicorp-payables-browser.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as XLSX from "xlsx";
import { collectSorocabaReport,collectSorocabaWorkbooks,previewSorocabaReport } from "../lib/clinicorp-payables-browser.mjs";
import { readSorocabaExport } from "../lib/payables-robot.ts";
import { runSaltoBatch, runSorocabaBatch, validateSorocabaDownloads } from "../lib/sorocaba-worker.mjs";

const qa = createRequire(process.env.LYVRA_BROWSER_QA
  ? resolve(process.env.LYVRA_BROWSER_QA, "package.json") : import.meta.url);
const { chromium } = qa("playwright");
const binary = (await import(pathToFileURL(qa.resolve("@sparticuz/chromium")).href)).default;
const url = "https://sistema.clinicorp.com/reports/financial/accounts-payable";
const today = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo"}).format(new Date());
const [year,month] = today.split("-");
const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
const period = `01/${month}/${year} — ${last}/${month}/${year}`;
function legacyTemplate(){
  const data = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(data,XLSX.utils.aoa_to_sheet([
    ["Unidade","ID do título","Fornecedor","Vencimento","Saldo em aberto","Situação","Valor pago"],
    ["Sorocaba","SYN-1","Fornecedor sintético",today,100.11,"Em aberto"],
    ["Sorocaba","SYN-2","Fornecedor sintético",today,0,"Pago",210],
  ]),"Contas");
  return XLSX.write(data,{type:"base64",bookType:"xlsx",compression:true});
}
function workbook(rows){
  const data=XLSX.utils.book_new();
  const total=rows.reduce((sum,row)=>sum+row[3],0);
  XLSX.utils.book_append_sheet(data,XLSX.utils.aoa_to_sheet([
    ["Competência","Vencimento","Conta","Valor","Forma Pagamento","Tipo","Classificação",
      "Fornecedor","CPF/CNPJ Fornecedor","Categoria","Pagamento","Observações"],
    ...rows,[null,null,null,total],
  ]),"Contas a Pagar");
  XLSX.utils.book_append_sheet(data,XLSX.utils.aoa_to_sheet([
    ["Categoria","Valor","% do total"],["Insumos",total,1],["Total",total,1],
  ]),"Total por categoria");
  return XLSX.write(data,{type:"base64",bookType:"xlsx",compression:true});
}
const day=today.split("-").reverse().join("/");
const open=["",day,"Conta sintética",100.11,"","Custo Fixo","","Fornecedor sintético","","Insumos","",""];
const paid=["",day,"Conta quitada",210,"","Custo Fixo","","Fornecedor sintético","","Insumos",day,""];
const legacy={Todos:legacyTemplate()};
const reports={"Contas a Pagar":workbook([open]),Pago:workbook([paid]),Todos:workbook([open,paid])};

function fixture(scenario){
  const defaultFilter=scenario.startsWith("default");
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <title>CLINICORP - CASAL ODONTO ${scenario==="unit"?"SALTO":"SO"}</title>
    <div id="form">
    <h1>Contas a Pagar</h1>
    <button aria-expanded="false">${scenario==="period"?"Período parcial":period}</button>
    <button role="combobox" aria-label="Situação" aria-expanded="false" id="status" aria-controls="statuses">
      ${defaultFilter?"Contas a Pagar":"Todos"}</button>
    <button role="combobox" aria-label="Fornecedor" id="supplier">Todos</button>
    <button role="combobox" aria-label="Tipo">Todas</button>
    <button role="combobox" aria-label="Classificação">Todas</button>
    <button role="combobox" aria-label="Categoria">Todas</button>
    <button id="list">Listar</button>
    <button id="xlsx" hidden>Exportar para XLSX</button>
    <div id="summary">${scenario==="staleTotal"?"R$ 5,55 total do período":""}</div>
    <button>Pagar</button><button>Gravar</button>
    ${scenario==="login"?"<button>Entrar</button>":""}
    </div>
    <div role="listbox" aria-label="Situação" id="${scenario==="defaultWrongMenu"?"other":"statuses"}" hidden>
      <button role="option">Contas a Pagar</button>
      <button role="option">Pago</button>
      ${scenario==="defaultMissing"?"":'<button role="option">Todos</button>'}
      ${scenario==="defaultDuplicate"?'<button role="option">Todos</button>':""}
    </div>
    <script>
      window.clicked = [];
      document.addEventListener('click',e=>{
        if(e.target.tagName==='BUTTON'){
          window.clicked.push(e.target.innerText);
          window.traceStep(e.target.innerText);
        }
      },true);
      const box=document.getElementById("status");
      const form=document.getElementById("form");
      const summary=document.getElementById("summary");
      const supplier=document.getElementById("supplier");
      const menu=document.querySelector('[role="listbox"]');
      box.onclick=()=>{
        box.setAttribute("aria-expanded","true");
        box.setAttribute("aria-label","Situação Contas a Pagar");
        form.setAttribute("aria-hidden","true");
        menu.hidden=false;
        if("${scenario}"==="defaultWrongUnit") document.title="CLINICORP - SALTO";
        if("${scenario}"==="defaultChangedDuringMenu") supplier.innerText="Somente um";
      };
      menu.onclick=e=>{
        box.setAttribute("aria-expanded","false");
        form.removeAttribute("aria-hidden");
        if("${scenario}"!=="defaultUnchanged") box.innerText=e.target.innerText;
        menu.hidden=true;
        if("${scenario}"==="defaultWrongFilter") supplier.innerText="Somente um";
      };
      let selected;
      document.getElementById("list").onclick = ()=>{
        selected=box.innerText;
        if("${scenario}"==="filter") supplier.innerText="Somente um";
        document.getElementById("xlsx").hidden = false;
        setTimeout(()=>{
          const fresh=box.cloneNode(true);
          fresh.id="fresh-status";
          fresh.setAttribute("aria-label","Situação "+selected);
          box.replaceWith(fresh);
          const value={"Contas a Pagar":"100,11",Pago:"210,00",Todos:"310,11"}[selected];
          summary.innerHTML="<div>R$&nbsp;"+value+"</div><div>total do período</div>";
          if("${scenario}"==="duplicate") summary.innerHTML+=summary.innerHTML;
          if("${scenario}"==="defaultMismatch" && selected==="Todos") summary.innerText="R$ 310,10 total do período";
          window.traceStep("total "+selected);
        },80);
      };
      document.getElementById("xlsx").onclick = ()=>{
        if("${scenario}"==="moving") summary.innerText="R$ 0,00 total do período";
        const files=${JSON.stringify(scenario==="defaultBatch"||scenario==="defaultMismatch"?reports:legacy)};
        const bytes=Uint8Array.from(atob(files[selected]),c=>c.charCodeAt(0));
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([bytes]));
        a.download = "contas.xlsx";
        a.click();
      };
    </script></html>`;
}

const browser = await chromium.launch({
  executablePath:await binary.executablePath(), headless:true,
  args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--disable-background-networking",
    "--host-resolver-rules=MAP * ~NOTFOUND"],
});
try {
  const context = await browser.newContext({offline:true,serviceWorkers:"block",acceptDownloads:true});
  let scenario;
  const requests = [];
  const timeline = [];
  await context.route("**/*", async route=>{
    const request = route.request();
    requests.push([request.method(),request.url()]);
    timeline.push("GET");
    if(request.url()!==url || request.method()!=="GET") return route.abort();
    await route.fulfill({status:200,contentType:"text/html",body:fixture(scenario)});
  });
  const page = await context.newPage();
  await page.exposeFunction("traceStep",step=>timeline.push(step));
  const blocked=[
    ["unit","wrong_unit",[]],["period","wrong_period",[]],
    ["login","login_required",[]],["filter","wrong_filters",["Listar"]],
    ["defaultWrongMenu","wrong_filters",["Contas a Pagar"]],
    ["defaultMissing","wrong_filters",["Contas a Pagar"]],
    ["defaultDuplicate","wrong_filters",["Contas a Pagar"]],
    ["defaultWrongUnit","wrong_unit",["Contas a Pagar"]],
    ["defaultChangedDuringMenu","wrong_filters",["Contas a Pagar"]],
    ["defaultUnchanged","wrong_filters",["Contas a Pagar","Todos"]],
    ["defaultWrongFilter","wrong_filters",["Contas a Pagar","Todos"]],
    ["staleTotal","report_unavailable",[]],
    ["duplicate","wrong_total",["Listar"]],
    ["moving","wrong_total",["Listar","Exportar para XLSX"]],
  ];
  for(const [variant,code,clicks] of blocked){
    scenario=variant;
    await assert.rejects(collectSorocabaReport(page,today),{message:code});
    assert.deepEqual(await page.evaluate(()=>window.clicked),clicks);
  }
  scenario="valid";
  const {bytes,from,to}=await collectSorocabaReport(page,today);
  assert.equal(from,year+"-"+month+"-01");
  assert.equal(to,year+"-"+month+"-"+last);
  assert.deepEqual(await page.evaluate(()=>window.clicked),["Listar","Exportar para XLSX"]);
  assert.equal(Buffer.from(bytes).toString("base64"),legacy.Todos);
  const previous=[{id:"SYN-2",supplier:"Fornecedor sintético",due:today,cents:21000,
    category:"Material",kind:"variable",interestCents:null,penaltyCents:null}];
  const {items,added,removed,missing}=await readSorocabaExport(previous,{bytes,from,to},today);
  assert.equal(items.length,1);
  assert.equal(items[0].cents,10011);
  assert.equal(items[0].id,"SYN-1");
  assert.equal(added,1);
  assert.equal(removed,1);
  assert.deepEqual(missing,[]);
  const repeated=await readSorocabaExport(items,{bytes,from,to},today);
  assert.deepEqual(repeated.items,items);
  assert.equal(repeated.unchanged,1);
  assert.equal(repeated.removed,0);
  assert.equal(repeated.added,0);
  scenario="default";
  const preview=await previewSorocabaReport(page,previous);
  assert.deepEqual(preview,{items,added,removed,missing,changed:0,unchanged:0});
  assert.deepEqual(await page.evaluate(()=>window.clicked),["Contas a Pagar","Todos","Listar","Exportar para XLSX"]);
  const expected=[
    "GET","Listar","total Contas a Pagar","Exportar para XLSX",
    "GET","Contas a Pagar","Pago","Listar","total Pago","Exportar para XLSX",
    "GET","Contas a Pagar","Todos","Listar","total Todos","Exportar para XLSX",
  ];
  timeline.length=0;
  scenario="defaultBatch";
  const batch=await collectSorocabaWorkbooks(page,today);
  assert.deepEqual(timeline,expected);
  assert.deepEqual(batch.totals,{open:10011,paid:21000,all:31011});
  assert.equal(Buffer.from(batch.open).toString("base64"),reports["Contas a Pagar"]);
  assert.equal(Buffer.from(batch.paid).toString("base64"),reports.Pago);
  assert.equal(Buffer.from(batch.all).toString("base64"),reports.Todos);
  const position=await validateSorocabaDownloads(batch,today);
  assert.deepEqual(position,{
    items:[{account:"Conta sintética",supplier:"Fornecedor sintético",due:today,
      category:"Insumos",cents:10011,kind:"fixed"}],
    openCents:10011,paidCents:21000,totalCents:31011,paidCount:1,missingSuppliers:0,
  });
  await assert.rejects(validateSorocabaDownloads({...batch,
    totals:{open:10010,paid:21001,all:31011}},today),{message:"wrong_total"});
  timeline.length=0;
  scenario="defaultMismatch";
  await assert.rejects(collectSorocabaWorkbooks(page),{message:"wrong_total"});
  assert.deepEqual(timeline,expected.slice(0,-1));
  assert.deepEqual(requests, Array.from({length:blocked.length+8},()=>["GET",url]));
  // New ephemeral context. All pages and the session are synthetic. A form
  // error or challenge may not be retried with the same credentials.
  const signIn="https://sistema.clinicorp.com/auth/login?from=%2Freports%2Ffinancial%2Faccounts-payable";
  const syntheticSaltoTitle="CLINICORP - TESTE DE UNIDADE B";
  const checkSession=async ({blocked=false,stale=false,salto=false,switched="",noPaid=false}={})=>{
    const visits=[],steps=[];
    // Only the initial visit and the sign-in may load a document. The rest
    // of the session switches views and remounts the form via the app menu.
    const template=fixture("defaultBatch");
    const html=noPaid ? template
      .replace('selected=box.innerText;', 'selected=box.innerText; if (selected==="Pago") { const refreshed=box.cloneNode(true); refreshed.id="fresh-status"; box.replaceWith(refreshed); return; }')
      .replace('Todos:"310,11"', 'Todos:"100,11"')
      .replace(reports.Todos,reports["Contas a Pagar"]) : template;
    const app=html.replace("</html>",`
      <button id="toggle" aria-label="Menu">Menu</button>
      <button id="reports" hidden>Relatórios</button>
      <section id="catalog" hidden>
        <h1>Relatórios</h1>
        <nav aria-label="Relatórios">
          <button id="finance" aria-expanded="false">Financeiro</button>
          <button id="payables" hidden>Contas a Pagar</button>
        </nav>
      </section>
      <script>
        const switched=${JSON.stringify(switched)};
        const sorocabaTitle=document.title;
        if (${salto} && switched!=="login") document.title=${JSON.stringify(syntheticSaltoTitle)};
        document.getElementById("xlsx").addEventListener("click",()=>{
          if(switched==="download" && selected==="Pago") document.title=sorocabaTitle;
        });
        const toggle=document.getElementById("toggle");
        const reportsLink=document.getElementById("reports");
        const catalog=document.getElementById("catalog");
        const finance=document.getElementById("finance");
        const payables=document.getElementById("payables");
        toggle.onclick=()=>{ reportsLink.hidden=false; };
        reportsLink.onclick=()=>{
          history.pushState({}, "", "/reports");
          if(switched==="menu") document.title=sorocabaTitle;
          reportsLink.hidden=true;
          form.hidden=true;
          setTimeout(()=>{ catalog.hidden=false; },80);
        };
        finance.onclick=()=>{
          finance.setAttribute("aria-expanded","true");
          payables.hidden=false;
        };
        payables.onclick=()=>{
          history.pushState({}, "", "${url}");
          payables.hidden=true;
          finance.setAttribute("aria-expanded","false");
          catalog.hidden=true;
          document.getElementById("fresh-status").replaceWith(box);
          box.innerText="Contas a Pagar";
          box.setAttribute("aria-label","Situação");
          if (!${stale}) {
            summary.replaceChildren();
            document.getElementById("xlsx").hidden=true;
          }
          form.hidden=false;
        };
      </script></html>`);
    const session=await browser.newContext({offline:true,serviceWorkers:"block",acceptDownloads:true});
    const launch=async()=>({
      close:()=>session.close(),
      newPage:async()=>{
        const p=await session.newPage();
        await p.exposeFunction("traceStep",step=>steps.push(step));
        return p;
      },
    });
    await session.route("**/*",async route=>{
      const address=route.request().url();
      visits.push([route.request().method(),address]);
      if(address!==url || route.request().method()!=="GET") return route.abort();
      if (visits.length!==2) return route.fulfill({contentType:"text/html",body:
        `<script>history.replaceState({},'', '${signIn}');</script>`+
        '<meta charset="utf-8"><input aria-label="Usuário"><input type="password">'+
        (blocked?'<input autocomplete="one-time-code">':'')+
        `<button onclick="location.href='${url}'">Entrar</button>`});
      return route.fulfill({contentType:"text/html",body:app});
    });
    const result=salto
      ? await runSaltoBatch({user:"teste-b",password:"exemplo-b",title:syntheticSaltoTitle},today,launch)
      : await runSorocabaBatch({user:"teste",password:"exemplo"},today,launch);
    assert.deepEqual(visits,Array.from({length:blocked?1:2},()=>["GET",url]));
    const menuSteps=["Menu","Relatórios","Financeiro","Contas a Pagar"];
    if (blocked) {
      assert.deepEqual(steps,[]);
      assert.deepEqual(result,{error:"challenge"});
    } else if (switched) {
      const first=["Listar","total Contas a Pagar","Exportar para XLSX"];
      const traces={
        login:[],
        menu:[...first,"Menu","Relatórios"],
        download:[...first,...menuSteps,"Contas a Pagar","Pago","Listar","total Pago","Exportar para XLSX"],
      };
      assert.deepEqual(result,{error:"wrong_unit"});
      assert.deepEqual(steps,traces[switched]);
    } else if (noPaid) {
      assert.deepEqual(steps,["Listar","total Contas a Pagar","Exportar para XLSX",...menuSteps,
        "Contas a Pagar","Pago","Listar",...menuSteps,"Contas a Pagar","Todos","Listar","total Todos","Exportar para XLSX"]);
      assert.deepEqual(result,{...position,paidCents:0,paidCount:0,totalCents:position.openCents});
    } else if (stale) {
      assert.deepEqual(steps,["Listar","total Contas a Pagar","Exportar para XLSX",...menuSteps]);
      assert.deepEqual(result,{error:"collection_failed"});
    } else {
      assert.deepEqual(steps,expected.slice(1).flatMap(step=>step==="GET"?menuSteps:[step]));
      assert.deepEqual(result,position);
    }
  };
  await checkSession({blocked:true});
  await checkSession({stale:true});
  await checkSession();
  await checkSession({salto:true,blocked:true});
  await checkSession({salto:true,stale:true});
  for (const switched of ["login","menu","download"]) await checkSession({salto:true,switched});
  await checkSession({salto:true});
  await checkSession({noPaid:true});
  console.log("Sem XLSX de Pago, duas exportações equivalentes conferidas no Chromium offline.");
  console.log("Duas unidades simuladas · desafio, resultado anterior e troca de unidade no login, menu e download bloqueados.");
  console.log("Chromium offline · três relatórios validados por unidade e duas coletas individuais de Sorocaba.");
} finally {
  await browser.close();
}
