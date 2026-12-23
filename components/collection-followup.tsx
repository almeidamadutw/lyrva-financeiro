import { useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { contactChannels, defaultFilters, followupSummary, lastOptions, milestones, nextOptions, schedule } from "@/lib/collection-followup";
import type { FollowupFilters } from "@/lib/collection-followup";

const field="block h-10 w-full min-w-0 max-w-full rounded-xl border border-[#dbe4de] bg-white px-2 text-sm text-[#213e33] focus-visible:outline-2 focus-visible:outline-[#00884a]";
const label="grid min-w-0 gap-1.5 text-xs font-medium text-[#435b50]";
const grid="grid min-w-0 grid-cols-1 gap-3 @sm:grid-cols-2 @4xl:grid-cols-4";

export function FollowupPanel({filters:f,change,owners,multiple,problem}:{
  filters:FollowupFilters; change:(v:FollowupFilters)=>void; owners:string[]; multiple:boolean; problem:string;
}) {
  const [open,setOpen]=useState(false);
  const active=followupSummary(f);
  function update(key:keyof FollowupFilters,value:string) {
    const next={...f,[key]:value};
    if(key==="lastStatus" && value==="no") next.lastFrom=next.lastTo=next.channel="";
    if(["lastFrom","lastTo","channel"].includes(key)&&value&&f.lastStatus==="no") next.lastStatus="";
    if(key==="nextStatus" && value==="none") next.nextFrom=next.nextTo="";
    if(["nextFrom","nextTo"].includes(key)&&value&&f.nextStatus==="none") next.nextStatus="";
    change(next);
  }
  function input(key:keyof FollowupFilters,title:string,mode:"numeric"|"decimal"|"date"="date") {
    return <label className={label}>{title}
      <input className={field} type={mode==="date"?"date":"text"} value={f[key]} onChange={e=>update(key,e.target.value)}
        inputMode={mode==="date"?undefined:mode} placeholder={mode==="decimal"?"0,00":mode==="numeric"?"Dias":undefined}/>
    </label>;
  }
  function select(key:keyof FollowupFilters,title:string,options:Record<string,string>,all="Todas") {
    return <label className={label}>{title}
      <select className={field} value={f[key]} onChange={e=>update(key,e.target.value)}>
        {all&&<option value="">{all}</option>}
        {Object.entries(options).map(([key,text])=><option key={key} value={key}>{text}</option>)}
      </select>
    </label>;
  }
  return <div className="@container min-w-0 border-t border-[#e4ebe6] pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" aria-expanded={open} aria-controls="followup-panel"
        className="flex min-h-9 items-center gap-2 rounded-lg text-sm font-semibold text-[#126244]" onClick={()=>setOpen(!open)}>
        <SlidersHorizontal className="size-4"/>Filtros de cobrança
        {active.length>0&&<span className="rounded-full bg-[#e2f4eb] px-2 py-0.5 text-xs">{active.length}</span>}
        <ChevronDown className={"size-4 "+(open?"rotate-180":"")}/>
      </button>
      {active.length>0&&<button type="button" onClick={()=>change(defaultFilters)} className="min-h-9 text-sm font-medium text-[#246345] underline underline-offset-4">Limpar filtros de cobrança</button>}
    </div>
    {!open && active.length>0 && <p className="break-words text-xs leading-5 text-[#52665b]">{active.join(" · ")}</p>}
    <div id="followup-panel" hidden={!open}>
      <div className="mt-2 grid gap-4 rounded-2xl bg-[#f5f8f5] p-3 @sm:p-4">
        <div className={grid}>
          {select("step","Etapa por atraso",Object.fromEntries([["0","Aguardando prazo"],...milestones.map(m=>[String(m.days),"D+"+m.days+" · "+m.label])]))}
          {select("owner","Responsável",Object.fromEntries(owners.map(o=>[o,o])),"Todos")}
          {input("minDays","Atraso mínimo (dias)","numeric")}
          {input("maxDays","Atraso máximo (dias)","numeric")}
        </div>
        <div className={grid}>
          {multiple && select("balanceScope","Filtrar saldo por",{patient:"Paciente na unidade",bill:"Boleto"},"")}
          {input("minBalance","Saldo mínimo (R$)","decimal")}
          {input("maxBalance","Saldo máximo (R$)","decimal")}
          <p className="self-end text-xs leading-5 text-[#50665a]">O filtro de saldo considera só valores conferidos.{multiple?" Por paciente, usa todos os vencidos da unidade.":""}</p>
        </div>
        <div className={grid}>
          {select("lastStatus","Última cobrança",lastOptions)}
          {select("channel","Canal da última cobrança",contactChannels,"Todos")}
          {input("lastFrom","Última cobrança de")}
          {input("lastTo","Última cobrança até")}
        </div>
        <div className={grid}>
          {select("nextStatus","Próxima ação",nextOptions)}
          {input("nextFrom","Próxima ação de")}
          {input("nextTo","Próxima ação até")}
          <p className="self-end text-xs leading-5 text-[#50665a]">Datas por boleto, no horário de São Paulo. Retornos combinados têm prioridade.</p>
        </div>
      </div>
    </div>
    {problem&&<p role="alert" className="mt-2 text-sm font-medium text-[#9b402c]">{problem}</p>}
  </div>;
}

export function CollectionSchedule({due,eligibleAt,step,action}:{due:string;eligibleAt:string;step:number;action:string}) {
  return <section aria-label="Prazos de cobrança" className="rounded-2xl border border-[#dae7de] bg-[#f5f9f6] p-4 text-[#203f34]">
    <p className="text-xs font-semibold text-[#52695d]">Próxima ação</p>
    <p className="mt-1 text-sm font-semibold">{action}</p>
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium text-[#116244]">Ver etapas da régua</summary>
      <ol className="mt-3 grid gap-1">
        {schedule(due,eligibleAt).map(m=><li key={m.days} aria-current={m.days===step?"step":undefined}
          className="flex flex-wrap items-center gap-x-2 rounded-lg px-2 py-1.5 text-xs aria-current:bg-[#d9efdf] aria-current:font-bold">
          <span className="w-10 font-semibold">D+{m.days}</span>
          <span>{m.label}</span><time dateTime={m.date} className="ml-auto tabular-nums">{m.date.split("-").reverse().join("/")}</time>
        </li>)}
      </ol>
      <p className="mt-2 text-xs leading-5">A primeira cobrança aguarda 3 dias úteis. Os demais prazos contam dias corridos desde o vencimento. As etapas orientam a equipe e não comprovam contato ou envio.</p>
    </details>
    {step>=60&&<p className="mt-2 text-xs leading-5 text-[#74501b]">Confira os retornos antes de registrar uma carta. Qualquer protesto exige revisão documental, contratual e jurídica.</p>}
  </section>;
}
