// Teste isolado, com Playwright e @sparticuz/chromium do ambiente de QA.
// Ex.: LYVRA_BROWSER_QA=../qa node tests/run-clinicorp-payables-browser.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as XLSX from "xlsx";
import { collectSorocabaReport,previewSorocabaReport } from "../lib/clinicorp-payables-browser.mjs";
import { readSorocabaExport } from "../lib/payables-robot.ts";

const qa = createRequire(process.env.LYVRA_BROWSER_QA
  ? resolve(process.env.LYVRA_BROWSER_QA, "package.json") : import.meta.url);
const { chromium } = qa("playwright");
const binary = (await import(pathToFileURL(qa.resolve("@sparticuz/chromium")).href)).default;
const url = "https://sistema.clinicorp.com/reports/financial/accounts-payable";
const today = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo"}).format(new Date());
const [year,month] = today.split("-");
const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
const period = `01/${month}/${year} — ${last}/${month}/${year}`;
const data = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(data,XLSX.utils.aoa_to_sheet([
  ["Unidade","ID do título","Fornecedor","Vencimento","Saldo em aberto","Situação"],
  ["Sorocaba","SYN-1","Fornecedor sintético",today,100.11,"Em aberto"],
  ["Sorocaba","SYN-2","Fornecedor sintético",today,0,"Pago"],
]),"Contas");
const workbook = XLSX.write(data,{type:"base64",bookType:"xlsx",compression:true});

function fixture(scenario){
  const defaultFilter=scenario.startsWith("default");
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <title>CLINICORP - CASAL ODONTO ${scenario==="unit"?"SALTO":"SO"}</title>
    <h1>Contas a Pagar</h1>
    <button aria-expanded="false">${scenario==="period"?"Período parcial":period}</button>
    <button role="combobox" aria-label="Situação" aria-expanded="false" id="status" aria-controls="statuses">
      ${defaultFilter?"Contas a Pagar":"Todos"}</button>
    <div role="listbox" aria-label="Situação" id="${scenario==="defaultWrongMenu"?"other":"statuses"}" hidden>
      <button role="option">Contas a Pagar</button>
      ${scenario==="defaultMissing"?"":'<button role="option" id="all">Todos</button>'}
      ${scenario==="defaultDuplicate"?'<button role="option">Todos</button>':""}
    </div>
    <button role="combobox" aria-label="Fornecedor" id="supplier">Todos</button>
    <button role="combobox" aria-label="Tipo">Todas</button>
    <button role="combobox" aria-label="Classificação">Todas</button>
    <button role="combobox" aria-label="Categoria">Todas</button>
    <button id="list">Listar</button>
    <button id="xlsx" hidden>Exportar para XLSX</button>
    <button>Pagar</button><button>Gravar</button>
    ${scenario==="login"?"<button>Entrar</button>":""}
    <script>
      window.clicked = [];
      document.addEventListener('click',e=>{
        if(e.target.tagName==='BUTTON') window.clicked.push(e.target.innerText);
      },true);
      const box=document.getElementById("status");
      const menu=document.querySelector('[role="listbox"]');
      const all=document.getElementById("all");
      box.onclick=()=>{
        box.setAttribute("aria-expanded","true");
        menu.hidden=false;
        if("${scenario}"==="defaultWrongUnit") document.title="CLINICORP - SALTO";
      };
      if(all) all.onclick=()=>{
        box.setAttribute("aria-expanded","false");
        menu.hidden=true;
        if("${scenario}"!=="defaultUnchanged") box.innerText="Todos";
        if("${scenario}"==="defaultWrongFilter") document.getElementById("supplier").innerText="Somente um";
      };
      document.getElementById("list").onclick = ()=>{
        if("${scenario}"==="filter") document.getElementById("supplier").innerText="Somente um";
        document.getElementById("xlsx").hidden = false;
      };
      document.getElementById("xlsx").onclick = ()=>{
        const bytes=Uint8Array.from(atob("${workbook}"),c=>c.charCodeAt(0));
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
  await context.route("**/*", async route=>{
    const request = route.request();
    requests.push([request.method(),request.url()]);
    if(request.url()!==url || request.method()!=="GET") return route.abort();
    await route.fulfill({status:200,contentType:"text/html",body:fixture(scenario)});
  });
  const page = await context.newPage();
  const blocked=[
    ["unit","wrong_unit",[]],["period","wrong_period",[]],
    ["login","login_required",[]],["filter","wrong_filters",["Listar"]],
    ["defaultWrongMenu","wrong_filters",["Contas a Pagar"]],
    ["defaultMissing","wrong_filters",["Contas a Pagar"]],
    ["defaultDuplicate","wrong_filters",["Contas a Pagar"]],
    ["defaultWrongUnit","wrong_unit",["Contas a Pagar"]],
    ["defaultUnchanged","wrong_filters",["Contas a Pagar","Todos"]],
    ["defaultWrongFilter","wrong_filters",["Contas a Pagar","Todos"]],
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
  assert.equal(Buffer.from(bytes).toString("base64"),workbook);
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
  assert.deepEqual(requests, Array.from({length:blocked.length+2},()=>["GET",url]));
  console.log("Chromium offline ·",blocked.length,"bloqueios e 2 coletas XLSX com inclusão, baixa e reprocessamento.");
} finally {
  await browser.close();
}
