"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ArrowDownLeft, ArrowUpRight, CalendarDays, FileUp, LoaderCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FinanceExcelButton, FinanceReportButton } from "@/components/finance-report-button";
import dynamic from "next/dynamic";
import { getPayablesRobot, getSupabaseBrowserClient } from "@/lib/supabase/client";
import { analyticsUnitCode } from "@/lib/collection-analytics";
import { availablePeriods, periodName } from "@/lib/monthly-closing";
import {
  atSP, charge, findText, flowFor, kinds, matchesDate, money, paidRows, payableReport,
  payableSchema, plus, ranges, rolledFlow, spDay, total, when,
  type Code, type Order, type Payables, type PayChange, type PayUnit, type Range,
} from "@/lib/payables";
import type { OpenBill } from "@/lib/payables-import";
import type { FinanceReport } from "@/lib/finance-report-pdf";

const PayablesSource = dynamic(() => import("@/components/sorocaba-position").then(m => m.PayablesSource));
const AutomationShortcut = dynamic(() => import("@/components/payables-automation").then(m => m.AutomationShortcut));
const card="surface-card min-w-0 rounded-[20px] p-4 @xl:p-5";
const title="font-display text-xl font-semibold tracking-tight text-[#14382d]";
const small="text-[13px] leading-relaxed text-[#52695e]";
const field="min-h-10 min-w-0 max-w-full rounded-xl border border-[#d5e1da] bg-white px-3 text-sm";
const flex="flex flex-wrap items-center gap-2";
const line=flex+" justify-between gap-y-3";
const stack="grid min-w-0 gap-4";
const tabs={forecast:"Previsão",paid:"Pagas",open:"Em aberto",orders:"Compras STERYA"};
type Tab=keyof typeof tabs;
type Context={data:Payables;beta:boolean};
type Editor={save:(code:Code,action:PayChange)=>Promise<boolean>;busy:boolean};
const unitNames=(d:Payables)=>d.units.map(u=>u.name).join(" e ");
const typeNames={all:"Todos os custos",...kinds};
type Kind=keyof typeof typeNames;
function Notice({children}:{children:ReactNode}){
  return <div role="status" className="flex items-start gap-2 rounded-xl bg-[#fff5da] p-3 text-sm leading-relaxed text-[#774415]">
    <AlertCircle className="mt-0.5 size-4 shrink-0"/><div>{children}</div></div>;
}
function Downloads({report,beta}:{report:FinanceReport;beta:boolean}){
  const get=()=>beta?{...report,title:"Beta · "+report.title,filename:"beta-"+report.filename}:report;
  return <div className={flex}><FinanceReportButton report={get} disabled={!report.rows.length}/>
    <FinanceExcelButton report={get} disabled={!report.rows.length}/></div>;
}
function Stats({items}:{items:[string,number|null][]}){
  return <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,155px),1fr))] gap-2">
    {items.map(([label,value])=><div key={label} className="rounded-2xl bg-[#edf4ef] px-4 py-3 first:bg-[#143d32] first:text-white">
      <dt className="text-xs font-medium opacity-85">{label}</dt>
      <dd className="mt-1 break-words text-lg font-semibold tabular-nums">{money(value)}</dd></div>)}</dl>;
}
function Table({columns,rows,empty}:{columns:string[];rows:string[][];empty:string}){
  if(!rows.length)return <p className={small+" rounded-xl bg-[#f4f7f5] p-4"}>{empty}</p>;
  return <div className="max-h-[30rem] min-w-0 overflow-auto rounded-xl border border-[#e0e9e2]" tabIndex={0}>
    <table className="w-full text-left text-[13px] tabular-nums"><thead className="sticky top-0 bg-[#edf4ef]">
      <tr>{columns.map(c=><th key={c} scope="col" className="whitespace-nowrap px-3 py-3 font-semibold last:text-right">{c}</th>)}</tr>
    </thead><tbody className="divide-y divide-[#ebefed]">{rows.map((r,i)=><tr key={i} className="hover:bg-[#f6f9f7]">
      {r.map((v,j)=><td key={j} className="max-w-64 whitespace-pre-line break-words px-3 py-3 align-top last:whitespace-nowrap last:text-right last:font-semibold">{v}</td>)}
    </tr>)}</tbody></table></div>;
}
function TypeFilter({value,onChange}:{value:Kind;onChange:(v:Kind)=>void}){
  return <select aria-label="Tipo de custo" className={field} value={value} onChange={e=>onChange(e.target.value as Kind)}>
    {Object.entries(typeNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>;
}

export function AccountsPayable({unit,beta,initialOpen,onAutomation}:{
  unit:string;beta:boolean;initialOpen?:boolean;onAutomation?:()=>void;
}){
  const pilot=beta&&(unit==="sorocaba"||unit==="salto"||unit==="todas");
  const [tab,select]=useState<Tab>(initialOpen||pilot?"open":"forecast");
  const [month,setMonth]=useState(availablePeriods()[0]);
  const [attempt,reload]=useState(0);
  const period=tab==="paid"?month:availablePeriods()[0];
  const sources=pilot&&tab==="open";
  const code = unit === "salto" ? "salto_de_pirapora" : "sorocaba";
  const panelUnit = sources && unit === "todas" ? "sorocaba" : unit;
  const refresh=<Button variant="outline" className="rounded-xl" onClick={()=>reload(n=>n+1)}><RefreshCw/>Atualizar</Button>;
  const panel=<>
    {beta&&<Notice>Simulação com dados fictícios. As alterações ficam só nesta sessão. Use arquivos de teste.</Notice>}
    {sources&&<div className="flex justify-end">{refresh}</div>}
    {sources&&onAutomation&&<AutomationShortcut code={code} open={onAutomation}/>}
    <Panel key={[panelUnit,beta,period,attempt].join("/")} unit={panelUnit} beta={beta} month={period} tab={tab}/>
  </>;
  return <div className="@container min-w-0 space-y-4 text-[#19392f]">
    <div className={line}>
      <div className={flex+" rounded-2xl border border-[#dfe5df] bg-white p-1"} role="group" aria-label="Visões de contas a pagar">
        {Object.entries(tabs).map(([key,text])=><button type="button" key={key} onClick={()=>select(key as Tab)}
          aria-pressed={tab===key} className="min-h-9 rounded-xl px-3 py-2 text-sm font-medium hover:bg-[#f1f6f2] aria-pressed:bg-[#123d32] aria-pressed:text-white">{text}</button>)}
      </div>
      {tab==="paid"&&<select aria-label="Mês dos pagamentos" className={field} value={month} onChange={e=>setMonth(e.target.value)}>
        {availablePeriods().map(p=><option value={p} key={p}>{periodName(p)}</option>)}</select>}
      {!sources&&refresh}
    </div>
    {sources?<PayablesSource key={unit} code={code} allUnits={unit==="todas"} initialSimulation={initialOpen}>{panel}</PayablesSource>:panel}
  </div>;
}

async function request(month:string,code?:string,change?:PayChange){
  const {data,error}=await getSupabaseBrowserClient().rpc("accounts_payable",{p_month:month,p_unit_code:code,p_change:change});
  if(error)throw error;
  const result=payableSchema.parse(data);
  if(result.month!==month||(code&&result.units.some(u=>u.code!==code)))throw Error("scope");
  return result;
}

function Panel({unit,month,tab,beta}:{unit:string;month:string;tab:Tab;beta:boolean}){
  const [data,setData]=useState<Payables>();
  const [failed,fail]=useState(false);
  const [busy,setBusy]=useState(false);
  const code=analyticsUnitCode(unit)??undefined;
  useEffect(()=>{
    let version=0;
    const load=()=>{
      const current=++version;
      request(month,code).then(d=>{if(current===version)setData(d);}).catch(()=>{if(current===version)fail(true);});
    };
    load();
    const robot=beta&&tab==="open"&&(code==="sorocaba"||code==="salto_de_pirapora")?getPayablesRobot(code):undefined;
    let seen=robot?.getSnapshot().successes;
    const unsubscribe=robot?.subscribe(()=>{
      const successes=robot.getSnapshot().successes;
      if(seen!==successes){seen=successes;load();}
    });
    return ()=>{version++;unsubscribe?.();};
  },[month,code,beta,tab]);
  async function save(target:Code,change:PayChange){
    if(busy||!data?.units.some(u=>u.code===target))return false;
    setBusy(true);
    try{
      const response=await request(month,target,change);
      if(response.today!==data.today){fail(true);return false;}
      setData(current=>current&&({...current,units:current.units.map(u=>
        u.code===target&&(u.position?.revision??0)<=(response.units[0].position?.revision??0)?response.units[0]:u)}));
      toast.success(change.action==="position"?"Posição conferida.":change.ref?"Compra conferida.":"Compra reaberta.");
      return true;
    }catch(e){
      const conflict=typeof e==="object"&&e&&"code" in e&&e.code==="40001";
      toast.error(conflict?"Outra pessoa atualizou esses dados. Atualize e confira a nova versão.":"Não foi possível confirmar a alteração. Atualize a tela antes de tentar de novo.");
      return false;
    }finally{setBusy(false);}
  }
  if(failed)return <Notice>Não foi possível validar os dados desta unidade e período. Use Atualizar para tentar novamente.</Notice>;
  if(!data)return <div role="status" className={card+" "+flex}><LoaderCircle className="size-4 animate-spin"/>Consultando as unidades…</div>;
  if(tab==="forecast")return <Forecast data={data} beta={beta}/>;
  if(tab==="paid")return <Paid data={data} beta={beta}/>;
  if(tab==="open")return <Outstanding data={data} beta={beta} busy={busy} save={save}/>;
  return <Purchases data={data} beta={beta} busy={busy} save={save}/>;
}

function Forecast({data,beta}:Context){
  const {units,today}=data;
  const sections=units.map(u=>({name:u.name,amounts:rolledFlow([u],today),cash:u.cashCents}));
  if(units.length>1)sections.unshift({name:"Consolidado",amounts:rolledFlow(units,today),
    cash:units.every(u=>u.cashCents!==null)?units.reduce((s,u)=>s+(u.cashCents??0),0):null});
  const rows=sections.flatMap(({name,amounts})=>([7,30] as const).map(n=>{
    const input=amounts?.[n===7?"in7":"in30"]??null;
    const out=amounts?.[n===7?"out7":"out30"]??null;
    const net=input!==null&&out!==null?input-out:null;
    return {name,n,input,out,net,end:when(plus(today,n-1))};
  }));
  const context=units.map(u=>u.name+" · "+atSP(u.forecastAt)+(!flowFor(u,today)?" · indisponível":"")).join("\n");
  const report=payableReport("Previsão de caixa","Clinicorp · A partir de "+when(today)+" · Os 30 dias incluem os primeiros 7. Traço indica dado indisponível.\n"+context,
    ["Unidade","Prazo","Até","Entradas","Saídas","Variação"],rows.filter(r=>r.input!==null||r.out!==null).map(r=>
      [r.name,r.n+" dias",r.end,money(r.input),money(r.out),money(r.net)]),[1.3,.7,.95,1,1,1]);
  return <div className={stack}>
    <section className={card+" "+stack}>
      <div className={line}><div><h2 className={title}>Previsão de caixa</h2>
        <p className={small}>A partir de {when(today)}, incluindo hoje. Os 30 dias já incluem a primeira semana.</p></div>
        <Downloads report={report} beta={beta}/></div>
      {rows.some(r=>r.net===null)&&<Notice>Há valores indisponíveis no Clinicorp. O traço indica o que falta. O consolidado exige dados das duas unidades para cada valor.</Notice>}
      <div className="grid min-w-0 gap-3 @3xl:grid-cols-2">
        {sections.map(({name,cash},i)=><article key={name} className={"min-w-0 rounded-2xl p-4 "+(i===0?"bg-[#143d32] text-white @3xl:col-span-2":"border border-[#e1e9e3] bg-[#f6f9f7]")}>
          <div className={line}><h3 className="text-base font-semibold">{name}</h3>
            {cash!==null&&<span className="text-sm">Caixa apurado · {money(cash)}</span>}</div>
          <div className={"mt-3 grid gap-3 "+(i===0?"@2xl:grid-cols-2":"")}>
            {rows.filter(r=>r.name===name).map(r=><div key={r.n} className={"rounded-xl p-3 "+(i===0?"bg-white/10":"bg-white")}>
              <div className={flex+" text-sm font-medium"}><CalendarDays className="size-4"/>{r.n} dias · até {r.end}</div>
              <dl className="mt-3 space-y-2 text-sm tabular-nums">
                <div className={line}><dt className={flex}><ArrowDownLeft className="size-4"/>Entradas</dt><dd>{money(r.input)}</dd></div>
                <div className={line}><dt className={flex}><ArrowUpRight className="size-4"/>Saídas</dt><dd>{money(r.out)}</dd></div>
                <div className={line+" border-t border-current/15 pt-2 font-semibold"}><dt>Variação prevista</dt>
                  <dd className={r.net!==null&&r.net<0?(i===0?"text-[#ffcf9b]":"text-[#9f401d]"):""}>{money(r.net)}</dd></div>
              </dl></div>)}
          </div>
        </article>)}
      </div>
      <p className={small}>A variação é a diferença entre entradas e saídas previstas no Clinicorp. O saldo de caixa depende da abertura informada no fechamento e da conferência dos recebimentos. Compras e listas importadas ficam fora desse cálculo.</p>
      <p className={small+" whitespace-pre-line"}>Leituras do Clinicorp em horário de São Paulo{"\n"}{context}</p>
    </section>
  </div>;
}

function Paid({data,beta}:Context){
  const [kind,setKind]=useState<Kind>("all");
  const [query,search]=useState("");
  const [date,select]=useState("");
  const end=[plus(new Date(Date.UTC(+data.month.slice(0,4),+data.month.slice(5,7),1)).toISOString().slice(0,10),-1),data.today].sort()[0];
  const filtered=data.units.flatMap(u=>paidRows(u).map(r=>({...r,name:u.name})))
    .filter(r=>(!date||r.day===date)&&(kind==="all"||r.kind===kind)&&findText(r.category,query))
    .sort((a,b)=>b.day.localeCompare(a.day)||a.category.localeCompare(b.category,"pt-BR"));
  const complete=data.units.every(u=>u.paidCents!==null&&!u.paidError&&u.through!==null&&u.through>=(date||end));
  const classified=data.units.every(u=>u.costs!==null);
  const sum=(k:Kind)=>complete&&(classified||k==="all"||k==="unknown")?total(filtered.filter(r=>k==="all"||k===r.kind)):null;
  const coverage=data.units.map(u=>u.name+" · "+(u.paidCents===null||!u.through?"Sem leitura":money(u.paidCents)+" até "+when(u.through)+" · "+atSP(u.paidAt))+(u.paidError?" · última leitura falhou":"")).join("\n");
  const report=payableReport("Despesas pagas",periodName(data.month)+" · "+typeNames[kind]+(date?" · "+when(date):"")+(query?" · "+query:"")+
    (complete?"":" · Cobertura parcial")+"\nTotais do mês antes dos filtros\n"+coverage,
    ["Pagamento","Unidade","Categoria","Custo","Lançamentos","Pago"],filtered.map(r=>[when(r.day),r.name,r.category,kinds[r.kind],String(r.count??"—"),money(r.cents)]),[1,1.3,2,1.2,1,1.1]);
  return <section className={card+" "+stack}>
    <div className={line}><div><h2 className={title}>Pagamentos de {periodName(data.month)}</h2>
      <p className={small}>Saídas do Clinicorp agrupadas por dia, categoria e tipo de custo.</p></div><Downloads report={report} beta={beta}/></div>
    <div className="grid gap-2 @2xl:grid-cols-2">{data.units.map((u,i)=><div key={u.code} className="rounded-xl bg-[#f4f7f5] p-3 text-sm">
      <h3 className="font-semibold">{u.name} · {money(u.paidCents)}</h3><p className={small}>{coverage.split("\n")[i].split(" · ").slice(1).join(" · ")}</p></div>)}</div>
    {!complete&&<Notice>A cobertura do período está incompleta. Confira as datas das últimas leituras por unidade antes de usar os valores disponíveis.</Notice>}
    {!classified&&<Notice>Custos sem conciliação por dia e categoria ficam sem classificação. O detalhamento pode chegar depois do total pago.</Notice>}
    <div className={flex}>
      <input aria-label="Pesquisar categoria" type="search" placeholder="Buscar categoria" className={field+" flex-1"} maxLength={80} value={query} onChange={e=>search(e.target.value)}/>
      <TypeFilter value={kind} onChange={setKind}/>
      <label className={flex+" text-sm"}>Dia<input aria-label="Dia do pagamento" type="date" className={field} min={data.month} max={end} value={date} onChange={e=>select(e.target.value)}/></label>
      {date&&<Button variant="ghost" onClick={()=>select("")}>Mês inteiro</Button>}
    </div>
    <Stats items={[["Total filtrado",sum(kind)],["Fixos",sum("fixed")],["Variáveis",sum("variable")],["Sem classificação",sum("unknown")]]}/>
    <Table columns={report.columns} rows={report.rows} empty="Nenhum pagamento disponível para os filtros selecionados."/>
  </section>;
}

const billHead=["Unidade","Título","Fornecedor","Categoria","Custo","Vencimento","Juros","Multa","Saldo"];
const billRow=(r:OpenBill,name:string)=>[name,r.id,r.supplier,r.category,kinds[r.kind],when(r.due),money(r.interestCents),money(r.penaltyCents),money(r.cents)];

function ImportPosition({data,save,busy}:Pick<Context,"data">&Editor){
  const [dest,choose]=useState<string>(data.units.length===1?data.units[0].code:"");
  const u=data.units.find(unit=>unit.code===dest);
  const [reading,read]=useState(false);
  const [error,warn]=useState("");
  const [previewRevision,setPreviewRevision]=useState(0);
  const [preview,show]=useState<OpenBill[]>();
  const [confirmed,confirm]=useState(false);
  const file=useRef<HTMLInputElement>(null);
  const reset=()=>{show(undefined);confirm(false);warn("");};
  async function parse(input:File){
    if(!u)return;
    read(true);reset();setPreviewRevision(u.position?.revision??0);
    try{
      const {readOpenBills}=await import("@/lib/payables-import");
      show(await readOpenBills(input,u.code,data.today));
    }catch(e){warn(e instanceof Error?e.message:"Não foi possível ler este arquivo.");}
    finally{read(false);}
  }
  async function template(){
    if(!u)return;
    try{
      const {downloadOpenBillsTemplate}=await import("@/lib/payables-import");
      await downloadOpenBillsTemplate(u.code);
    }catch{warn("Não foi possível baixar o modelo. Tente novamente.");}
  }
  async function commit(){
    if(!u||!preview||!confirmed||previewRevision!==(u.position?.revision??0))return;
    if(await save(u.code,{action:"position",revision:previewRevision,items:preview}))reset();
  }
  return <section className={card+" "+stack}>
    <div><h3 className={title}>Atualizar contas em aberto</h3>
      <p className={small}>Use a lista completa de títulos em aberto de uma única unidade. Inclua fornecedor, vencimento e saldo em aberto. CSV ou XLSX com uma aba, até 1.000 títulos e 2 MB.</p>
      <p className={small}>A prévia é local. Ao salvar, só os campos utilizados vão para o LYVRA. Não inclua dados de pacientes.</p></div>
    <div className={flex}>
      <select aria-label="Unidade da importação" value={dest} disabled={reading||busy} onChange={e=>{reset();choose(e.target.value);}} className={field}>
        <option value="">Escolha a unidade</option>{data.units.map(v=><option key={v.code} value={v.code}>{v.name}</option>)}</select>
      <Button variant="outline" className="rounded-xl" onClick={template} disabled={!u||reading||busy}>Baixar modelo</Button>
      <input hidden aria-label="Arquivo de contas" type="file" ref={file} accept=".csv,.xlsx" disabled={!u||reading||busy}
        onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void parse(f);}}/>
      <Button className="rounded-xl" disabled={!u||reading||busy} onClick={()=>file.current?.click()}>
        {reading?<LoaderCircle className="animate-spin"/>:<FileUp/>}{reading?"Lendo…":"Selecionar arquivo"}</Button>
    </div>
    {error&&<Notice>{error}</Notice>}
    {preview&&u&&<div className={stack}>
      <h4 className="font-semibold">Prévia de {u.name} · {preview.length} título(s) · {money(total(preview))}</h4>
      <Table columns={billHead} rows={preview.map(r=>billRow(r,u.name))} empty="Nenhum título."/>
      <Notice>A nova lista substitui a posição de {u.name}{u.position?" de "+atSP(u.position.at)+" ("+money(total(u.position.items))+")":""}. As versões anteriores ficam no histórico. O Clinicorp e a previsão de caixa permanecem iguais.</Notice>
      {previewRevision!==(u.position?.revision??0)&&<Notice>A posição mudou depois da prévia. Selecione o arquivo novamente para conferir os saldos atuais.</Notice>}
      <label className="flex cursor-pointer items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} className="mt-0.5 size-4 shrink-0 accent-[#143d32]" onChange={e=>confirm(e.target.checked)}/>
        Conferi que esta lista contém todas e somente as contas em aberto de {u.name} e que os saldos já incluem os encargos aplicáveis.</label>
      <div className={flex}><Button className="rounded-xl" disabled={busy||!confirmed||previewRevision!==(u.position?.revision??0)} onClick={commit}>{busy?"Salvando…":"Salvar posição"}</Button>
        <Button variant="outline" disabled={busy} onClick={reset}>Cancelar</Button></div>
    </div>}
  </section>;
}

function Outstanding({data,beta,busy,save}:Context&Editor){
  const [kind,setKind]=useState<Kind>("all");
  const [query,search]=useState("");
  const [range,select]=useState<Range>("all");
  const all=data.units.flatMap(u=>u.position?.items.map(r=>({...r,name:u.name}))??[]);
  const scoped=all.filter(r=>(kind==="all"||kind===r.kind)&&findText([r.supplier,r.id,r.category].join(" "),query));
  const filtered=scoped.filter(r=>matchesDate(r.due,data.today,range)).sort((a,b)=>a.due.localeCompare(b.due));
  const complete=data.units.every(u=>!!u.position);
  const stale=data.units.some(u=>u.position&&spDay(new Date(u.position.at))!==data.today);
  const sum=(r:Range)=>complete?total(scoped.filter(b=>matchesDate(b.due,data.today,r))):null;
  const details=data.units.map(u=>u.name+" · "+(u.position?"Importação de "+atSP(u.position.at):"Sem lista")).join("\n");
  const report=payableReport("Contas em aberto",ranges[range]+" em "+when(data.today)+" · "+typeNames[kind]+(query?" · "+query:"")+
    " · Encargos informativos. Dados da última importação por unidade.\n"+details,billHead,filtered.map(r=>billRow(r,r.name)),[1.15,.8,1.4,1.25,1,1,.9,.9,1.1]);
  return <div className={stack}>
    <section className={card+" "+stack}>
      <div className={line}><div><h2 className={title}>Títulos por fornecedor</h2>
        <p className={small}>{beta?"A simulação atualiza apenas a lista fictícia de "+unitNames(data)+".":"A consulta automática do Clinicorp traz previsões agregadas. O detalhe abaixo depende da última lista importada."}</p></div>
        <Downloads report={report} beta={beta}/></div>
      <div className="grid min-w-0 gap-3 @2xl:grid-cols-2">
        {data.units.map(u=><article className="min-w-0 rounded-xl bg-[#f4f7f5] p-3" key={u.code}>
          <div className={line+" font-semibold"}><h3>{u.name}</h3>{u.position&&<span>{money(total(u.position.items))}</span>}</div>
          {u.position?<><p className={small}>{u.position.items.length} título(s) · {atSP(u.position.at)} · {u.position.actor}</p>
            <details className={small+" mt-1"}><summary className="cursor-pointer font-medium">Últimas importações</summary>
              {u.imports.map(m=><p key={m.revision}>v{m.revision} · {m.count} título(s) · {atSP(m.at)} · {m.actor}</p>)}</details></>
            :<p className={small}>Aguardando a primeira lista.</p>}
        </article>)}
      </div>
      {!complete&&<Notice>Falta a lista de {data.units.filter(u=>!u.position).map(u=>u.name).join(" e ")}. O saldo geral fica indisponível até a importação.</Notice>}
      {stale&&<Notice>Há listas anteriores a hoje. Os vencimentos foram comparados com {when(data.today)}. Confira os pagamentos no Clinicorp e atualize a posição antes de usar esses saldos.</Notice>}
      {!!all.length&&<>
        <div className={flex}>
          <input type="search" aria-label="Pesquisar fornecedor" placeholder="Fornecedor, título ou categoria" className={field+" min-w-[min(100%,230px)] flex-1"} maxLength={80} value={query} onChange={e=>search(e.target.value)}/>
          <TypeFilter value={kind} onChange={setKind}/>
        </div>
        <Stats items={[["Saldo em aberto",sum("all")],["Vencidas",sum("late")],["Próximos 7 dias",sum("week")],["Próximos 30 dias",sum("month")]]}/>
        <p className={small}>Os prazos contam a partir de hoje. Os primeiros 7 dias estão incluídos nos 30.</p>
        <div className={line}>
          <select aria-label="Vencimento" className={field} value={range} onChange={e=>select(e.target.value as Range)}>
            {Object.entries(ranges).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
          <span className="text-sm font-medium">{filtered.length} título(s) · {complete?"Saldo filtrado":"Subtotal disponível"} de {money(total(filtered))}</span>
        </div>
        <Table columns={report.columns} rows={report.rows} empty="Nenhum título encontrado com esses filtros."/>
        <p className={small}>Juros {money(charge(filtered,"interestCents"))} · Multas {money(charge(filtered,"penaltyCents"))}. Os encargos são informativos e ficam com traço se faltar algum valor. Não são somados novamente.</p>
      </>}
    </section>
    <ImportPosition data={data} save={save} busy={busy}/>
  </div>;
}

const states={pending:"A conferir",done:"Conferidas",all:"Todas as compras"};
const status=(r:Order)=>r.status==="recebido"?"Recebido":"Comprado";
function OrderLine({item,u,save,busy,locked}:{item:Order;u:PayUnit;locked:boolean}&Editor){
  const [ref,edit]=useState("");
  const valid=/^[A-Za-z0-9._/-]{1,100}$/.test(ref.trim());
  return <article className={line+" min-w-0 border-t border-[#e5eae5] py-3"}>
    <div className="min-w-0 break-words text-sm">
      <h4 className="font-semibold">{item.code} · {u.name}</h4>
      <p className={small}>{when(item.date)} · {status(item)}{item.reference?" · "+item.reference:""}</p>
      {item.at&&<p className={small}>{item.ref?"Clinicorp · "+item.ref:"Reaberta"} · {item.actor} · {atSP(item.at)}</p>}
    </div>
    <form className={flex+" min-w-0"} onSubmit={e=>{
      e.preventDefault();
      if(locked||busy||(!item.ref&&!valid))return;
      void save(u.code,{action:"check",revision:item.revision,id:item.id,ref:item.ref?null:ref.trim()});
    }}>
      {!item.ref&&<input className={field+" w-48"} disabled={busy||locked} aria-label={"Referência no Clinicorp de "+item.code} value={ref} maxLength={100}
        onChange={e=>edit(e.target.value)} placeholder="Código no Clinicorp"/>}
      <Button variant="outline" className="rounded-xl" disabled={locked||busy||(!item.ref&&!valid)}>{item.ref?"Reabrir":"Conferir"}</Button>
    </form>
  </article>;
}
function Purchases({data,beta,busy,save}:Context&Editor){
  const [query,search]=useState("");
  const [mode,choose]=useState<keyof typeof states>("pending");
  const [count,setCount]=useState(30);
  const matches=data.units.flatMap(u=>u.purchases.map(item=>({u,item})))
    .filter(({item})=>(mode==="all"||Boolean(item.ref)===(mode==="done"))&&findText([item.code,item.reference,item.ref].join(" "),query))
    .sort((a,b)=>b.item.date.localeCompare(a.item.date));
  const locked=(u:PayUnit)=>!u.purchasesAt||u.purchasesError||spDay(new Date(u.purchasesAt))!==data.today;
  const source=data.units.map(u=>u.name+" · "+atSP(u.purchasesAt)+(locked(u)?" · leitura pendente":"")).join("\n");
  const report=payableReport("Compras STERYA",states[mode]+" · Conferência manual. O recebimento do material não confirma pagamento.\n"+source,
    ["Unidade","Data","Pedido","Situação","Ref. STERYA","Ref. Clinicorp","Última alteração","Responsável"],matches.map(({u,item:r})=>
      [u.name,when(r.date),r.code,status(r),r.reference??"—",r.ref??"Pendente",r.at?atSP(r.at):"—",r.actor??"—"]),[1.1,.9,.9,.95,1,1,1.1,1.3]);
  return <section className={card+" "+stack}>
    <div className={line}><div><h2 className={title}>Conferência de compras</h2>
      <p className={small}>Pedidos comprados ou recebidos em {unitNames(data)}.</p></div><Downloads report={report} beta={beta}/></div>
    <p className={small}>Localize o lançamento da compra no Clinicorp e informe apenas o código, sem espaços. Conferir registra o vínculo no LYVRA. O pedido não gera uma nova despesa nem uma baixa financeira.</p>
    <div className={flex}>
      <input type="search" aria-label="Buscar pedido" placeholder="Pedido ou referência" value={query} maxLength={100} className={field+" flex-1"} onChange={e=>{search(e.target.value);setCount(30);}}/>
      <select aria-label="Conferência" className={field} value={mode} onChange={e=>{choose(e.target.value as keyof typeof states);setCount(30);}}>
        {Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
    </div>
    {data.units.some(locked)&&<Notice>Uma ou mais unidades aguardam atualização. As conferências dessas unidades ficam suspensas até uma nova leitura.</Notice>}
    <p className={small+" whitespace-pre-line"}>{source}</p>
    {!matches.length?<p className={small}>Nenhuma compra disponível com esses filtros.</p>:<div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold">{matches.length} pedido(s)</h3>
      {matches.slice(0,count).map(({u,item})=><OrderLine key={u.code+item.id+item.revision} item={item} u={u} save={save} busy={busy} locked={locked(u)}/>)}
      {matches.length>count&&<Button variant="outline" onClick={()=>setCount(n=>n+30)}>Mostrar mais compras</Button>}
    </div>}
  </section>;
}
