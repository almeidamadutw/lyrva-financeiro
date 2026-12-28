"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { AlertCircle, ArrowUpRight, CalendarDays, LoaderCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DreTrend } from "@/components/dre-trend";
import { FinanceExcelButton, FinanceReportButton } from "@/components/finance-report-button";
import type { FinanceReport } from "@/lib/finance-report-pdf";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { availablePeriods, dateTime, periodName } from "@/lib/monthly-closing";
import { money, monthLabel } from "@/lib/monthly-dre";
import type { DreData, Metric } from "@/lib/monthly-dre";
import {
  annualLabels, annualMetrics, annualPdf, annualSummary, isCash, issuePeriod, measure, readAnnual, shortMonth, trendFor,
} from "@/lib/annual-finance";
import {
  arrearsFields, arrearsKeys, arrearsReport, arrearsSummary, arrearsTrend, phases, readArrears,
} from "@/lib/annual-arrears";
import type { ArrearsData, ArrearsKey } from "@/lib/annual-arrears";

type Props={unit:string;beta:boolean;openDre?:(month:string)=>void};
type Common={year:number;refresh:()=>void;latest:string};
type Mode="result"|"arrears";
type ResponseData={mode:"result";data:DreData}|{mode:"arrears";data:ArrearsData};

const card="surface-card min-w-0 rounded-[20px] p-4 @xl:p-5";
const muted="text-[13px] leading-relaxed text-[#52695e]";
const title="font-display text-xl font-semibold tracking-tight text-[#14382d]";
const select="min-h-10 min-w-0 max-w-full cursor-pointer rounded-xl border border-[#d5e1da] bg-white px-2 text-sm font-medium";
const group="flex min-w-0 flex-wrap items-center gap-1 rounded-2xl border border-[#dfe5df] bg-white p-1";
const chip="min-h-9 rounded-xl px-3 py-2 text-sm font-medium hover:bg-[#f1f6f2] aria-pressed:bg-[#123d32] aria-pressed:text-white";
const badge="inline-flex items-center gap-1 rounded-full bg-[#edf4ef] px-2.5 py-1 text-xs font-medium text-[#375c4d]";
const monthName=(m:string)=>shortMonth(m).replace(/^./,letter=>letter.toUpperCase());
const goToMonth=(id:string)=>document.getElementById(id)?.focus();

export function AnnualFinance({unit,beta,openDre}:Props) {
  const [mode,setMode]=useState<Mode>("result");
  const [attempt,reload]=useState(0);
  const current=availablePeriods()[0];
  const [year,selectYear]=useState(Number(current.slice(0,4)));
  const latest=Number(current.slice(0,4))===year?current:year+"-12-01";
  function change(next:Mode) {
    if(next==="result"&&year>Number(current.slice(0,4)))selectYear(Number(current.slice(0,4)));
    setMode(next);
  }
  return <div className="@container grid min-w-0 gap-4 text-sm text-[#18382d]">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className={group} role="group" aria-label="Painel anual">
        <button className={chip} aria-pressed={mode==="result"} onClick={()=>change("result")}>Resultado anual</button>
        <button className={chip} aria-pressed={mode==="arrears"} onClick={()=>change("arrears")}>Inadimplência</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 font-medium"><CalendarDays className="size-4"/>Ano
          <select className={select} value={year} onChange={e=>selectYear(Number(e.target.value))} aria-label="Ano do painel">
            {Array.from({length:Math.max(mode==="arrears"?2027:2026,Number(current.slice(0,4)))-2025},(_,i)=>2026+i)
              .reverse().map(y=><option key={y}>{y}</option>)}
          </select>
        </label>
        <Button variant="outline" className="rounded-xl" onClick={()=>reload(n=>n+1)}><RefreshCw/>Atualizar</Button>
      </div>
    </div>
    <AnnualQuery key={[mode,latest,unit,beta,attempt].join("/")} unit={unit} beta={beta} mode={mode} latest={latest}
      year={year} refresh={()=>reload(n=>n+1)} openDre={openDre}/>
  </div>;
}

// Mount a fresh reader on scope or year changes. Do not keep the last
// successful response visible if a new membership check fails.
function AnnualQuery(props:Props&Common&{mode:Mode}) {
  const {mode,year,latest,unit}=props;
  const [source,setSource]=useState<ResponseData>();
  const [error,setError]=useState("");
  useEffect(()=>{
    const abort=new AbortController();
    async function read() {
      const db=getSupabaseBrowserClient();
      const {data,error}=mode==="result"
        ?await db.rpc("monthly_dre",{p_month:latest}).abortSignal(abort.signal)
        :await db.rpc("annual_arrears",{p_year:year}).abortSignal(abort.signal);
      if(abort.signal.aborted)return;
      if(error?.code==="42501"){
        setError("O painel anual exige acesso de gestão à unidade selecionada.");
        return;
      }
      if(error)throw Error();
      if(mode==="result") {
        const parsed=readAnnual(data,latest,unit);
        if(!parsed)throw Error();
        setSource({mode,data:parsed});
      }else{
        const parsed=readArrears(data,year,unit);
        if(!parsed)throw Error();
        setSource({mode,data:parsed});
      }
    }
    void read().catch(()=>{
      if(!abort.signal.aborted)setError("Não foi possível conferir a sequência de meses e os valores. Confira a unidade e atualize o painel.");
    });
    return ()=>abort.abort();
  },[mode,year,latest,unit]);
  if(error)return <div role="alert" className={card+" flex flex-wrap items-center gap-3"}>
    <AlertCircle className="size-5 text-amber-800"/>{error}<Button variant="outline" onClick={props.refresh}>Tentar novamente</Button>
  </div>;
  if(!source)return <p className={card+" flex min-h-44 items-center justify-center gap-2"} role="status">
    <LoaderCircle className="size-5 animate-spin"/>Consultando {year}…
  </p>;
  return source.mode==="result"
    ?<Results data={source.data} beta={props.beta} openDre={props.openDre}/>
    :<Arrears data={source.data} beta={props.beta}/>;
}

function Downloads({report,disabled}:{report:()=>FinanceReport;disabled:boolean}) {
  return <div className="flex flex-wrap gap-2">
    <FinanceExcelButton report={report} disabled={disabled}/><FinanceReportButton report={report} disabled={disabled}/>
  </div>;
}

function Highlight({name,tag,dark,children}:{name:string;tag:string;dark:boolean;children:ReactNode}) {
  return <article className={"min-w-0 rounded-[20px] border p-5 "+(dark?"border-[#113d32] bg-[#113d32] text-white":"border-[#dae4dc] bg-white")}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-semibold">{name}</h3><span className={badge}>{tag}</span>
    </div>
    {children}
  </article>;
}

function Line({label,value,main=false}:{label:string;value:string;main?:boolean}) {
  return <div className={main?"mb-3 border-b border-current/15 pb-3":"flex flex-wrap items-center justify-between gap-x-3 py-1"}>
    <dt className="text-[13px]">{label}</dt>
    <dd className={"break-words font-semibold tabular-nums "+(main?"font-display mt-1 text-[clamp(22px,2.5cqw,30px)] leading-tight":"")}>{value}</dd>
  </div>;
}

function GroupPills({groups,selected,change}:{groups:{name:string;code:string}[];selected:string;change:(value:string)=>void}) {
  if(groups.length<2)return null;
  return <div className={group} role="group" aria-label="Detalhar unidade">
    {groups.map(g=><button key={g.code} className={chip} aria-pressed={g.code===selected} onClick={()=>change(g.code)}>{g.name}</button>)}
  </div>;
}

function ChartOptions({show,all,setAll,children}:{show:boolean;all:boolean;setAll:(all:boolean)=>void;children:ReactNode}) {
  return <div className="flex flex-wrap items-center justify-between gap-3">
    <h2 className={title}>Evolução no ano</h2>
    <div className="flex min-w-0 flex-wrap gap-2">
      {children}
      {show&&<select aria-label="Unidades no gráfico" className={select} value={all?"all":"units"} onChange={e=>setAll(e.target.value==="all")}>
        <option value="units">Por unidade</option><option value="all">Consolidado</option>
      </select>}
    </div>
  </div>;
}

function Notes({notes}:{notes:string[]}) {
  if(!notes.length)return null;
  return <details className="min-w-0 rounded-2xl border border-[#efe0c1] bg-[#fff8e9] px-4 py-3 text-[#734c15]">
    <summary className="cursor-pointer font-semibold">Conferências e ajustes · {notes.length}</summary>
    <ul className="mt-3 list-disc space-y-2 pl-5 text-[13px] leading-5">{notes.map(note=><li key={note}>{note}</li>)}</ul>
  </details>;
}

function MonthGrid({headers,rows}:{headers:string[];rows:{id:string;label:string;status:string;values:string[];action?:ReactNode}[]}) {
  return <div className="mt-4 grid gap-3 @lg:grid-cols-2 @5xl:grid-cols-1 @5xl:gap-0">
    <div className="hidden gap-2 border-b border-[#dae4de] bg-[#f1f6f3] px-3 py-3 text-right text-[13px] font-semibold @5xl:grid"
      style={{gridTemplateColumns:"1.55fr repeat("+headers.length+",minmax(0,1fr))"}} aria-hidden>
      <span className="text-left">Mês</span>{headers.map(h=><span key={h} className="break-words">{h}</span>)}
    </div>
    {rows.map(r=><article key={r.id} id={r.id} tabIndex={-1}
      className="grid min-w-0 scroll-mt-24 content-start items-center gap-2 rounded-2xl border border-[#e2e9e3] p-3 focus-visible:outline-[#187654] @5xl:rounded-none @5xl:border-x-0 @5xl:border-t-0"
      >
      <div className="grid min-w-0 items-center gap-2 @5xl:grid-cols-[var(--annual-columns)]"
        style={{"--annual-columns":"1.55fr repeat("+headers.length+",minmax(0,1fr))"} as React.CSSProperties}>
        <div>
          <h4 className="font-semibold">{r.action??r.label}</h4>
          <p className="break-words text-xs leading-5 text-[#52695e]">{r.status}</p>
        </div>
        {r.values.map((value,j)=><div key={headers[j]} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 @5xl:block @5xl:text-right">
          <span className="text-xs text-[#52695e] @5xl:sr-only">{headers[j]}</span>
          <span className="break-words text-[13px] font-medium tabular-nums">{value}</span>
        </div>)}
      </div>
    </article>)}
  </div>;
}

function Results({data,beta,openDre}:{data:DreData;beta:boolean;openDre:Props["openDre"]}) {
  const [through,setThrough]=useState(data.month);
  const [metric,chooseMetric]=useState<Metric>("received");
  const [cumulative,setCumulative]=useState(false);
  const [all,setAll]=useState(false);
  const annual=annualSummary(data,through);
  const {sections,months}=annual;
  const [scope,selectScope]=useState(sections.at(-1)!.code);
  const detail=sections.find(s=>s.code===scope)!;
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className={title}>{annual.period}</h2>
        <p className={muted}>Posição atual · {dateTime(data.readAt)} · Horário de São Paulo</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex flex-wrap items-center gap-2">Acumular até
          <select className={select} aria-label="Acumular até" value={through} onChange={e=>setThrough(e.target.value)}>
            {data.units[0].months.map(m=><option value={m.month} key={m.month}>{monthName(m.month)}</option>)}
          </select>
        </label>
        <Downloads report={()=>annualPdf(annual,beta)} disabled={annual.empty}/>
      </div>
    </div>
    {annual.empty&&<p role="status" className={card}>Ainda não há dados financeiros para este período.</p>}
    <div className={"grid gap-3 "+(sections.length>1?"@3xl:grid-cols-3":"")}>
      {sections.map(s=><Highlight key={s.code} name={s.name} dark={s.code==="all"}
        tag={s.pending?s.pending+" de "+months.length+" com pendência":s.totals.partial?"Parcial":"Posição atual"}>
        <dl className={sections.length===1?"grid items-start gap-x-6 @2xl:grid-cols-2":""}>
          {annualMetrics.map(k=><Line key={k} label={annualLabels[k]} value={measure(k,s.totals[k])} main={k==="cash"}/>)}
        </dl>
        <p className="mt-3 border-t border-current/15 pt-3 text-xs">Meses fechados · {s.closedCount} de {months.length}</p>
      </Highlight>)}
    </div>
    <p className={muted}>O caixa segue a data das entradas e saídas. A margem usa o resultado e a receita totais.
      {annual.automatic&&" A receita do Clinicorp depende das baixas de serviços executados. Confira registros incompletos."}
      {sections.some(s=>s.pending>0)&&" Valores ausentes deixam os indicadores correspondentes pendentes no acumulado."}</p>
    <Notes notes={annual.issues.map(x=>x.unit+" · "+issuePeriod(x.dates,annual)+" · "+x.note)}/>
    <section className={card}>
      <ChartOptions show={sections.length>1} all={all} setAll={setAll}>
        <select aria-label="Indicador anual" className={select} value={metric} onChange={e=>chooseMetric(e.target.value as Metric)}>
          {annualMetrics.map(k=><option key={k} value={k}>{annualLabels[k]}</option>)}
        </select>
        <select aria-label="Valores do gráfico" className={select} value={cumulative?"year":"month"} onChange={e=>setCumulative(e.target.value==="year")}>
          <option value="month">Mês a mês</option><option value="year">Acumulado no ano</option>
        </select>
      </ChartOptions>
      <DreTrend key={through} series={trendFor(annual,metric,cumulative,all)} metric={metric}
        onMonth={month=>openDre?openDre(month):goToMonth("result-"+month)}/>
      <p className={muted+" mt-3"}>{cumulative?"Cada coluna considera os meses desde janeiro. ":""}
        {isCash(metric)?"Os movimentos de caixa não incluem o saldo inicial.":"O resultado usa os gastos por competência, com os ajustes da gestão."}</p>
    </section>
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={title}>Posição mensal · {detail.name}</h2>
        <GroupPills groups={sections} selected={scope} change={selectScope}/>
      </div>
      <MonthGrid headers={["Entradas","Saídas","Caixa","Receita","Gastos","Resultado","Margem"]}
        rows={detail.values.map((p,i)=>({
          id:"result-"+months[i],label:monthName(months[i]),
          status:(detail.closed[i]?"Fechado":"Aberto")+(p.profit===null||p.cash===null?" · Pendente":p.partial?" · Parcial":""),
          values:annualMetrics.map(k=>measure(k,p[k])),
          action:openDre?<button aria-label={"Ver DRE de "+periodName(months[i])} className="inline-flex items-center gap-1 text-[#116247] underline underline-offset-4" onClick={()=>openDre(months[i])}>
            {monthName(months[i])}<ArrowUpRight className="size-3.5"/></button>:undefined,
        }))}/>
      <p className={muted+" mt-3"}>O mês fechado mostra a posição atual. Consulte as versões salvas em Fechamento mensal.
        Os arquivos incluem todas as unidades do filtro superior.</p>
    </section>
  </>;
}

function Arrears({data,beta}:{data:ArrearsData;beta:boolean}) {
  const [from,start]=useState(1);
  const [to,end]=useState(12);
  const [metric,chooseMetric]=useState<ArrearsKey>("closingCents");
  const [all,setAll]=useState(false);
  const annual=arrearsSummary(data,from,to);
  const {sections}=annual;
  const [scope,selectScope]=useState(sections.at(-1)!.code);
  const detail=sections.find(s=>s.code===scope)!;
  const periods=data.units[0].months;
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className={title}>Carteira em atraso · {data.year}</h2>
        <p className={muted}>Consulta em {dateTime(data.readAt)} · Horário de São Paulo</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">De
          <select value={from} className={select} aria-label="Primeiro mês" onChange={e=>{
            const n=Number(e.target.value);start(n);if(n>to)end(n);
          }}>
            {periods.map((m,i)=><option key={m.month} value={i+1}>{monthName(m.month)}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2">Até
          <select value={to} className={select} aria-label="Último mês" onChange={e=>end(Number(e.target.value))}>
            {periods.map((m,i)=><option key={m.month} value={i+1} disabled={i+1<from}>{monthName(m.month)}</option>)}
          </select>
        </label>
        <Downloads disabled={!annual.hasData} report={()=>arrearsReport(annual,beta)}/>
      </div>
    </div>
    {!annual.hasData?<p role="status" className={card}>{annual.future?"O período ainda não começou. Os saldos aparecerão após as leituras da carteira.":"Sem leituras da carteira no período. Atualize após a sincronização."}</p>
      :<div className={"grid gap-3 "+(sections.length>1?"@3xl:grid-cols-3":"")}>
        {sections.map(s=><Highlight key={s.code} name={s.name} dark={s.code==="all"}
          tag={s.complete+" de "+s.actual.length+" meses com base"}>
          <dl className={sections.length===1?"grid items-start gap-x-6 @2xl:grid-cols-2":""}>
            {(["closingCents",...arrearsKeys.slice(0,-1)] as ArrearsKey[]).map(k=><Line key={k}
              main={k==="closingCents"} label={k==="closingCents"?"Saldo em "+monthLabel(s.last!.month):arrearsFields[k]} value={money(s.total[k])}/>)}
          </dl>
          <p className="mt-3 border-t border-current/15 pt-3 text-xs">{phases[s.last!.state]} · {dateTime(s.last?.asOf??null)}
            {s.last?.unverified?" · "+s.last.unverified+" em conferência":""}</p>
        </Highlight>)}
      </div>}
    <p className={muted}>Recebido inclui apenas a recuperação em dinheiro confirmada. Renegociações, descontos e cancelamentos reduzem a carteira à parte.
      Ajustes podem aumentar ou reduzir o saldo, sem movimento de caixa. Títulos que entraram e saíram entre as leituras podem ficar de fora.</p>
    <Notes notes={annual.warnings.map(w=>w.name+" · "+w.months.join(", ")+" · "+w.note)}/>
    {annual.hasData&&<section className={card}>
      <ChartOptions show={sections.length>1} all={all} setAll={setAll}>
        <select aria-label="Indicador da carteira" className={select} value={metric} onChange={e=>chooseMetric(e.target.value as ArrearsKey)}>
          {arrearsKeys.map(k=><option key={k} value={k}>{arrearsFields[k]}</option>)}
        </select>
      </ChartOptions>
      <DreTrend key={from+"-"+to} metric="received" series={arrearsTrend(annual,metric,all)}
        onMonth={month=>goToMonth("arrears-"+month)}/>
    </section>}
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={title}>Histórico mensal · {detail.name}</h2>
        <GroupPills groups={sections} selected={scope} change={selectScope}/>
      </div>
      <p className={muted+" mt-3"}>O saldo final de cada mês passa para a abertura do mês seguinte. Meses futuros ficam fora dos totais e do gráfico.</p>
      <MonthGrid headers={["Inicial","Novos atrasos","Recebido","Renegociado","Descontos","Cancelado","Ajustes","Final"]}
        rows={detail.rows.map(r=>({
          id:"arrears-"+r.month,label:monthName(r.month),
          status:[phases[r.state],r.asOf&&dateTime(r.asOf),r.unverified?r.unverified+" em conferência":""].filter(Boolean).join(" · "),
          values:arrearsKeys.map(k=>r.state==="future"?"—":money(r[k])),
        }))}/>
      <p className={muted+" mt-3"}>Os arquivos incluem as unidades e o intervalo selecionados. O consolidado usa a data da leitura mais antiga.</p>
    </section>
  </>;
}
