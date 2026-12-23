"use client";

import { Fragment, useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, ChevronRight, LoaderCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FinanceReportButton } from "@/components/finance-report-button";
import { DreTrend } from "@/components/dre-trend";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { revenueLabel } from "@/lib/finance-book";
import { availablePeriods, dateTime, periodName } from "@/lib/monthly-closing";
import {
  combined, drePdf, dreSchema, metricNames, money, percent, position, practices, ratio,
  seriesFor, statement, variation,
} from "@/lib/monthly-dre";
import type { DreData, DreUnit, Metric } from "@/lib/monthly-dre";

type Props = {
  beta:boolean;
  units:{code:string;value:string}[];
  initialMonth?:string;
  openClosing:(unit:string,month:string)=>void;
};
const title="font-display text-xl font-semibold tracking-tight text-[#14382d]";
const card="surface-card min-w-0 rounded-[20px] p-4 @xl:p-5";
const muted="text-[13px] leading-relaxed text-[#52695e]";
const select="min-h-10 max-w-full rounded-xl border border-[#d5e1da] bg-white px-2 py-1.5 text-[14px] font-medium";
const chip="min-h-9 rounded-xl px-3 py-2 text-[14px] font-medium hover:bg-[#f1f6f2] aria-pressed:bg-[#123d32] aria-pressed:text-white";

export function MonthlyDre({beta,units,initialMonth,openClosing}:Props) {
  const periods=availablePeriods();
  const [month,setMonth]=useState(initialMonth && periods.includes(initialMonth)?initialMonth:periods[0]);
  const [scope,setScope]=useState("all");
  const [limit,setLimit]=useState(6);
  const [metric,setMetric]=useState<Metric>("received");
  const [category,setCategory]=useState("");
  const [attempt,reload]=useState(0);
  const [data,setData]=useState<DreData>();
  const [error,setError]=useState("");
  const index=periods.indexOf(month);
  const key=units.map(u=>u.code).sort().join(",");
  useEffect(()=>{
    const abort=new AbortController();
    async function load() {
      const {data,error}=await getSupabaseBrowserClient().rpc("monthly_dre",{p_month:month}).abortSignal(abort.signal);
      if(abort.signal.aborted)return;
      if(error?.code==="42501")throw new Error("A DRE exige acesso de gestão a pelo menos uma unidade.");
      const parsed=dreSchema.safeParse(data);
      if(error||!parsed.success||parsed.data.month!==month||parsed.data.units.some(u=>!key.split(",").includes(u.code)))
        throw new Error("Confira o mês e suas unidades ou tente atualizar a DRE.");
      setData(parsed.data);
    }
    void load().catch(err=>{
      if(!abort.signal.aborted)setError(err instanceof Error?err.message:"Não foi possível carregar a DRE.");
    });
    return ()=>abort.abort();
  },[month,key,attempt]);

  function change(next:string) {
    if(!next||next===month)return;
    setError("");setData(undefined);setMonth(next);
  }
  function refresh() {
    setData(undefined);setError("");reload(n=>n+1);
  }
  const source=data?.month===month?data:undefined;
  const active=source?.units.some(u=>u.code===scope)?scope:"all";
  const visible=source?.units.filter(u=>active==="all"||u.code===active)??[];
  const enabled=visible.some(u=>u.months.some(r=>r.available));
  const categories=Array.from(new Set(visible.flatMap(u=>u.months.slice(-limit).flatMap(r=>r.categories.map(c=>c.category)))))
    .sort((a,b)=>a.localeCompare(b,"pt-BR"));
  const chosen=categories.includes(category)?category:"";
  function toClosing(u:DreUnit) {
    const target=units.find(unit=>unit.code===u.code);
    if(target)openClosing(target.value,month);
  }

  return <div className="@container grid min-w-0 gap-4 text-[14px] text-[#18382d]">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-1 rounded-2xl border border-[#dfe5df] bg-white p-1">
        <Button variant="ghost" size="icon" aria-label="Mês anterior" disabled={index>=periods.length-1} onClick={()=>change(periods[index+1])}><ArrowLeft/></Button>
        <CalendarDays className="size-4"/>
        <select className="min-h-9 cursor-pointer bg-white px-1 font-semibold" aria-label="Competência da DRE" value={month} onChange={e=>change(e.target.value)}>
          {periods.map(p=><option key={p} value={p}>{periodName(p).replace(/^./,s=>s.toUpperCase())}</option>)}
        </select>
        <Button variant="ghost" size="icon" aria-label="Mês seguinte" disabled={index<=0} onClick={()=>change(periods[index-1])}><ArrowRight/></Button>
      </div>
      {source && source.units.length>1 && <div role="group" aria-label="Unidades da DRE" className="flex flex-wrap items-center gap-1 rounded-2xl border border-[#dfe5df] bg-white p-1">
        <button className={chip} aria-pressed={active==="all"} onClick={()=>setScope("all")}>Comparar</button>
        {source.units.map(u=><button key={u.code} className={chip} aria-pressed={active===u.code}
          onClick={()=>setScope(u.code)}>{u.code==="sorocaba"?"Sorocaba":"Salto"}</button>)}
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="rounded-xl" onClick={refresh} disabled={!error&&!source}><RefreshCw/>Atualizar</Button>
        {source && <FinanceReportButton disabled={!enabled} report={()=>drePdf(source,visible,limit,beta)}/>}
      </div>
    </div>
    {error ? <div role="alert" className={card+" flex flex-wrap items-center gap-3"}>
      <AlertCircle className="size-5 text-amber-800"/>{error}<Button variant="outline" onClick={refresh}>Tentar novamente</Button>
    </div> : !source ? <p role="status" className={card+" flex min-h-48 items-center justify-center gap-2"}>
      <LoaderCircle className="size-5 animate-spin"/>Conferindo {periodName(month)}…
    </p> : <>
      <div className={"flex flex-wrap items-center justify-between gap-x-4 gap-y-1 "+muted}>
        <span>Posição atual · {periodName(month)} · {dateTime(source.readAt)}</span>
        {month.slice(0,7)===source.today.slice(0,7) && <span className="rounded-full bg-[#fbf0d9] px-3 py-1 font-medium text-[#744c14]">
          Mês em andamento · até {source.today.split("-").reverse().join("/")}
        </span>}
      </div>
      {visible.some(u=>u.months.at(-1)?.revenueSource==="clinicorp") &&
        <p className="rounded-xl bg-[#e8f4ed] px-4 py-3 text-[13px] text-[#265846]">
          A receita por competência é uma prévia dos serviços marcados como executados no Clinicorp. Se faltarem baixas, o resultado pode ficar abaixo do real.
        </p>}
      <Highlights units={visible} today={source.today} onReview={toClosing}/>
      <section className={card} aria-label="Evolução mensal">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={title}>Evolução mensal</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <select aria-label="Indicador da evolução" className={select} value={metric} onChange={e=>setMetric(e.target.value as Metric)}>
              {Object.entries(metricNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
            {metric==="costs" && <select aria-label="Categoria de gasto" className={select+" w-full @md:w-56"} value={chosen}
              onChange={e=>setCategory(e.target.value)}>
              <option value="">Todas as categorias</option>
              {categories.map(label=><option key={label} value={label}>{label}</option>)}
            </select>}
            <select aria-label="Período do gráfico" className={select} value={limit} onChange={e=>setLimit(Number(e.target.value))}>
              {[3,6,12].map(n=><option key={n} value={n}>{n} meses</option>)}
            </select>
          </div>
        </div>
        <DreTrend key={month} metric={metric} series={seriesFor(visible,source.today,metric,limit,chosen)} onMonth={change}/>
        <p className={"mt-3 "+muted}>{metric==="costs" ? chosen ? "Categoria do Clinicorp por competência, antes dos ajustes gerais."
          : "Gastos por competência incluem os ajustes da gestão. Use Despesas pagas para comparar as saídas do caixa."
          : metric==="paid" ? "Pagamentos pela data de saída do caixa, inclusive os que ainda estão sem competência."
          : metric==="received" ? "Entradas efetivas do Clinicorp, sem previsões. Divergências entre relatórios ficam pendentes."
          : metric==="cash" ? "Entradas menos saídas no mês, sem incluir o saldo inicial."
          : "A receita automática soma somente os procedimentos registrados como executados no Clinicorp, já com descontos. Meses sem execução registrada ficam pendentes."}
          {visible[0].months.length<limit && " Histórico disponível desde janeiro de 2026."}</p>
      </section>
      <Statement key={month+active} units={visible} today={source.today}/>
      <p className={muted}>A DRE usa a posição atual, inclusive pagamentos registrados depois do fechamento. Consulte as versões salvas em Fechamento mensal.
        O PDF inclui o caixa, a receita por competência, os gastos, o resultado e a margem das unidades selecionadas.</p>
    </>}
  </div>;
}

function Highlights({units,today,onReview}:{units:DreUnit[];today:string;onReview:(u:DreUnit)=>void}) {
  const {positions,columns,rows}=statement(units,today);
  const previous=units.map(u=>u.months.at(-2)).flatMap(m=>m?[position(m,today)]:[]);
  if(previous.length>1)previous.push(combined(previous));
  return <div className={"grid gap-3 "+(units.length>1?"@3xl:grid-cols-3":"")}>
    {positions.map((pos,i)=>{
      const u=units[i], row=rows[i];
      const delta=variation(pos.costs,previous[i]?.costs??null);
      const partial=pos.partial||previous[i]?.partial;
      const blocked=pos.profit===null;
      return <section key={columns[i]} className={"flex min-w-0 flex-col rounded-[20px] border p-5 "+
        (u?"border-[#dce6e0] bg-white":"border-[#113d32] bg-[#113d32] text-white")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            {u && <span className="size-2.5 rounded-full" style={{backgroundColor:practices[u.code].color}}/>}{columns[i]}
          </h2>
          <span className={"rounded-full px-2.5 py-1 text-xs font-medium "+(u?"bg-[#edf4ef] text-[#375c4d]":"bg-[#ffffff18] text-[#def5e9]")}>
            {row?.closed?"Mês fechado":pos.partial?"Parcial":blocked?"A conferir":(row?[row]:rows).some(r=>r.revenueSource==="clinicorp")?"Prévia":"Apurado"}
          </span>
        </div>
        <div className={"mt-4 grid gap-4 "+(units.length===1?"@3xl:grid-cols-3 @3xl:gap-6":"")}>
          <div>
            <p className="text-[13px]">Entradas do Clinicorp</p>
            <p className="mt-1 font-display text-[clamp(22px,2.4cqw,30px)] font-semibold tracking-tight tabular-nums">{money(pos.received)}</p>
            <dl className="mt-2 grid gap-1">
              {([["Saídas",pos.paid],["Resultado de caixa",pos.cash]] as const).map(([name,v])=>
                <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <dt className="text-[13px]">{name}</dt><dd className="font-semibold tabular-nums">{money(v)}</dd>
                </div>)}
            </dl>
          </div>
          <div className={"border-t pt-3 "+(units.length===1?"@3xl:border-l @3xl:border-t-0 @3xl:pt-0 @3xl:pl-6 ":"")+(u?"border-[#e4ebe6]":"border-white/20")}>
            <p className="text-[13px]">Gastos por competência</p>
            <p className="mt-1 font-display text-[clamp(22px,2.4cqw,30px)] font-semibold tracking-tight tabular-nums">{money(pos.costs)}</p>
            <p className={"mt-1 text-[13px] "+(u?"text-[#536e62]":"text-[#bce6d3]")}>
              {delta===null?"Sem variação comparável":(delta>0?"+":"")+percent(delta)+" vs. mês anterior"+(partial?" · parcial":"")}
            </p>
          </div>
          <dl className={"grid content-center gap-2 border-t pt-3 "+(units.length===1?"@3xl:border-l @3xl:border-t-0 @3xl:pt-0 @3xl:pl-6 ":"")+(u?"border-[#e4ebe6]":"border-white/20")}>
            {[["Receita por competência",money(pos.revenue)],["Resultado líquido",money(pos.profit)],["Margem líquida",ratio(pos.margin)]].map(([label,value])=>
              <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <dt className="text-[13px]">{label}</dt><dd className={"font-semibold tabular-nums "+(pos.profit!==null&&pos.profit<0&&label!=="Receita por competência"?(u?"text-[#a83d26]":"text-[#ffc4b0]"):"")}>{value}</dd>
              </div>)}
          </dl>
        </div>
        {u ? <>
          <p className="mt-3 text-[13px] font-medium text-[#356650]">{revenueLabel(row)}</p>
          {pos.notes.length>0 && <p className="mt-3 rounded-xl bg-[#fff6e3] px-3 py-2 text-[13px] leading-relaxed text-[#704811]">{pos.notes.join(" ")}</p>}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
            <button className="inline-flex items-center gap-1 font-semibold text-[#106348] underline underline-offset-4" onClick={()=>onReview(u)}
              aria-label={"Abrir fechamento de "+columns[i]}>{row.closed||!row.available||row.failed?"Ver fechamento":"Ver receita e ajustes"}<ArrowUpRight className="size-4"/></button>
            <span className="text-xs text-[#536e62]" title="Última consulta ao Clinicorp">{dateTime(row.checkedAt)}</span>
          </div>
        </> : <p className="mt-4 text-[13px] leading-relaxed text-[#d2ebdf]">
          {blocked?"A receita por competência e o resultado líquido dependem dos registros das duas unidades.":"A margem usa o resultado total dividido pela receita total."}
          {pos.partial && " Os gastos incluem valores parciais."}
        </p>}
      </section>;
    })}
  </div>;
}

function Statement({units,today}:{units:DreUnit[];today:string}) {
  const {columns,lines,cashLines,groups,positions}=statement(units,today);
  const [expanded,setExpanded]=useState<string[]>([]);
  const multiple=columns.length>1;
  const layout=multiple?"@max-2xl:grid @max-2xl:grid-cols-3 @max-2xl:gap-1 @max-2xl:py-3":"";
  function cells(values:(number|null)[],margin=false) {
    return values.map((v,i)=><td key={columns[i]} className={"px-1 py-3 text-right align-middle tabular-nums @2xl:px-3 "+
      (multiple?"@max-2xl:py-0 @max-2xl:text-left @max-2xl:text-[12px] @max-2xl:[overflow-wrap:anywhere] ":"")+
      (v!==null&&v<0?"text-[#a83d26]":"")}>
      {multiple && <span className="block text-xs font-normal text-[#50695d] @2xl:hidden">{i===1?"Salto":columns[i]}</span>}
      {margin?ratio(v):money(v)}
    </td>);
  }
  return <section className={card}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className={title}>Demonstração do resultado</h2>
      {groups.length>0 && <button type="button" className="text-[13px] font-semibold text-[#106348] underline underline-offset-4"
        onClick={()=>setExpanded(expanded.length===groups.length?[]:groups.map(g=>g.label))}>
        {expanded.length===groups.length?"Recolher categorias":"Expandir categorias"}</button>}
    </div>
    <p className={"mt-2 "+muted}>O caixa usa entradas e saídas do mês. A receita por competência soma os serviços marcados como executados no Clinicorp, com desconto. Vendas e recebimentos ficam separados dessa soma.</p>
    {positions.some(p=>p.partial) && <p className="mt-1 text-[13px] text-[#805522]">Prévia parcial. Confira os avisos por unidade antes de usar o resultado.</p>}
    <table className={"mt-3 w-full text-left "+(multiple?"@max-2xl:block":"")}>
      <thead className={multiple?"@max-2xl:hidden":""}><tr className="bg-[#123d32] text-white">
        <th className="rounded-l-xl px-3 py-3 font-medium">Indicador</th>
        {columns.map(c=><th key={c} className="px-3 py-3 text-right font-medium last:rounded-r-xl">{c}</th>)}
      </tr></thead>
      <tbody className={multiple?"@max-2xl:block":""}>
        {cashLines.map(renderLine)}
        <tr className={"bg-[#f5f7f4] text-[#436558] "+(multiple?"@max-2xl:block":"")}>
          <th colSpan={1+columns.length} className="px-3 py-2 text-[13px] font-semibold">Por competência</th>
        </tr>
        {lines.map(renderLine)}
      </tbody>
    </table>
    <p className={"mt-4 "+muted}>Gastos = despesas + custos adicionais − exclusões. Resultado = receita − gastos. A margem líquida indica quanto restou de cada R$ 100 de receita.</p>
  </section>;

  function renderLine(line:(typeof lines)[number]) {
    const strong=["costs","profit","margin","cash"].includes(line.key);
    return <Fragment key={line.key}>
      <tr className={layout+" border-b border-[#e2ece5] "+(strong?"bg-[#eaf4ee] font-semibold":"font-medium")}>
        <th scope="row" className="col-span-3 px-1 py-2 font-[inherit] @2xl:px-3">{line.label}</th>
        {cells(line.values,line.key==="margin")}
      </tr>
      {line.key==="expenses" && groups.map(g=>{
        const open=expanded.includes(g.label);
        return renderGroup(g,open);
      })}
    </Fragment>;
  }

  function renderGroup(group:(typeof groups)[number],open:boolean) {
    const Icon=open?ChevronDown:ChevronRight;
    return <Fragment key={group.label}>
      <tr className={layout+" border-b border-[#ecf1ed] text-[13px] text-[#385547]"}>
        <th scope="row" className="col-span-3 py-1.5 pl-1 font-medium @2xl:pl-4">
          <button className="inline-flex items-center gap-1 py-1 text-left hover:underline" type="button" aria-expanded={open}
            onClick={()=>setExpanded(list=>open?list.filter(k=>k!==group.label):[...list,group.label])}>
            <Icon className="size-4 shrink-0"/>{group.label}
          </button>
        </th>
        {cells(group.values)}
      </tr>
      {open && group.details.map(d=><tr key={d.label} className={layout+" border-b border-white bg-[#f5f8f5] text-[13px] text-[#496459]"}>
        <th scope="row" className="col-span-3 py-1.5 pl-4 font-normal [overflow-wrap:anywhere] @2xl:pl-10">{d.label}</th>
        {cells(d.values)}
      </tr>)}
    </Fragment>;
  }
}
