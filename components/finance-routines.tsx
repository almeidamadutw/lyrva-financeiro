"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CircleCheck, LoaderCircle, RefreshCw, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FinanceReportButton } from "@/components/finance-report-button";
import { analyticsUnitCode } from "@/lib/collection-analytics";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  calendarSchema, calendarTotals, dayLabel, formatRate, goalRows, goalsSchema, rate, recordTime,
  routineNames, selectRoutines, spToday, status, type Calendar, type Goal, type RoutineItem,
  type RoutineUnit, type Scope,
} from "@/lib/finance-routines";

const scopes = {
  today:"Hoje",late:"Em atraso",open:"Pendentes até hoje",all:"Mês inteiro",done:"Concluídas",history:"Histórico",
};
const inputClass="h-10 rounded-xl border border-[#dae4de] bg-white px-3 text-sm font-medium text-[#183b32]";
const panel="surface-card min-w-0 overflow-hidden rounded-[22px]";
const muted="text-xs leading-relaxed text-[#526a61]";
type Destination="agreements"|"collections"|"renegotiations"|"analytics"|"closing";
type Props={unit:string;beta:boolean;goTo:(view:Destination,code?:Goal["code"])=>void};

function GoalPanel({unit,beta,goTo}:{unit:Goal;beta:boolean;goTo:Props["goTo"]}) {
  return <section className={panel+" p-5 md:p-6"}>
    <p className="eyebrow">{unit.code==="sorocaba"?"Sorocaba":"Salto de Pirapora"}</p>
    <h3 className="font-display mt-1 text-xl font-semibold text-[#16362c]">Metas da cobrança</h3>
    <p className={muted}>Objetivo de 100% em cada indicador. Aguardando liberação para contato e fora das metas de acompanhamento · {unit.awaiting}.</p>
    <div className="mt-2 divide-y divide-[#e8ede9]">
      {goalRows(unit).map(([label,n,total,detail])=>{
        const pct=rate(n,total);
        return <div key={label} className="py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-semibold text-[#16362c]">{label}</h4>
            <span className="text-sm font-medium tabular-nums text-[#215447]">{formatRate(n,total)}</span>
          </div>
          {pct!==null&&<div className="my-2 h-1.5 overflow-hidden rounded-full bg-[#e7eee9]">
            <div className="h-full rounded-full bg-[#12885d]" style={{width:pct+"%"}}/>
          </div>}
          <p className={muted}>{detail}</p>
        </div>;
      })}
    </div>
    {beta&&<p className={muted}>Amostra fictícia independente dos casos editáveis no beta.</p>}
    <div className="mt-3 flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={()=>goTo("collections",unit.code)}>Régua de cobrança</Button>
      <Button variant="outline" size="sm" onClick={()=>goTo("renegotiations",unit.code)}>Renegociações</Button>
    </div>
  </section>;
}

function identity(code:string,i:RoutineItem){return code+"-"+i.day+"-"+i.key;}
function goalsReport(goals:Goal[],today:string,beta:boolean) {
  return {
    title:"Metas da cobrança · "+dayLabel(today),
    subtitle:(beta?"Simulação com dados fictícios. ":"")+"Carteira atual por unidade. Objetivo de 100% em cada indicador. O canal considera somente as tentativas registradas no mês.",
    columns:["Unidade","Indicador","Resultado","Faltam","Critério"],
    columnWeights:[103,148,96,69,264],
    rows:goals.flatMap(g=>goalRows(g).map(([title,n,total,criterion])=>[
      g.code==="sorocaba"?"Sorocaba":"Salto de Pirapora",title,formatRate(n,total),total?String(total-n):"—",criterion,
    ])),
    filename:"LYVRA-metas-"+today+".pdf",
  };
}

function routineReport(units:RoutineUnit[],scope:Scope,today:string,month:string,beta:boolean) {
  return {
    title:"Rotinas financeiras · "+scopes[scope],
    subtitle:(beta?"Simulação com dados fictícios. ":"")+units.map(u=>u.name).join(" e ")+" · "+month.slice(5)+"/"+month.slice(0,4)+" · Consulta em "+dayLabel(today),
    columns:["Unidade","Prazo","Rotina","Situação","Responsável","Registro"],
    columnWeights:[104,78,210,90,118,104],
    rows:units.flatMap(u=>selectRoutines(u,scope,today).map(i=>[
      u.name,dayLabel(i.day),routineNames[i.key],status(i,today,scope==="history"),i.actor??"—",recordTime(i.at),
    ])),
    filename:"LYVRA-rotinas-"+month+"-"+scope+".pdf",
  };
}

export function FinanceRoutines({unit,beta,goTo}:Props) {
  const [month,setMonth]=useState(()=>spToday().slice(0,7));
  const [scope,setScope]=useState<Scope>("today");
  const [calendar,setCalendar]=useState<Calendar>();
  const [goals,setGoals]=useState<Goal[]>();
  const [error,setError]=useState("");
  const [pending,setPending]=useState("");
  const generation=useRef(0);
  const code=analyticsUnitCode(unit)??undefined;
  const currentMonth=spToday().slice(0,7);
  const current=month===currentMonth;
  const load=useCallback(async()=>{
    const id=++generation.current;
    setPending("loading");setError("");setCalendar(undefined);setGoals(undefined);
    try {
      const db=getSupabaseBrowserClient();
      const [c,g]=await Promise.all([
        db.rpc("finance_routines",{p_month:month+"-01",p_unit_code:code}),
        current?db.rpc("collection_goals",{p_unit_code:code}):null,
      ]);
      if(id!==generation.current)return;
      const result=calendarSchema.safeParse(c.data);
      if(c.error||!result.success||result.data.month!==month+"-01" ||
         result.data.units.some(u=>code && u.code!==code))throw Error();
      setCalendar(result.data);
      const stats=goalsSchema.safeParse(g?.data);
      if(g&&!g.error&&stats.success&&result.data.units.every(u=>stats.data.units.some(s=>s.code===u.code))){
        setGoals(result.data.units.map(u=>stats.data.units.find(s=>s.code===u.code)!));
      }
    } catch {
      if(id===generation.current)setError("Não foi possível consultar as rotinas. Atualize para tentar novamente.");
    } finally {if(id===generation.current)setPending("");}
  },[code,current,month]);
  const invalidate=useCallback(()=>{generation.current++;},[]);
  useEffect(()=>{
    const timer=window.setTimeout(()=>void load(),0);
    return ()=>{window.clearTimeout(timer);invalidate();};
  },[load,invalidate]);
  async function toggle(u:RoutineUnit,item:RoutineItem){
    if(!calendar||pending||item.day>calendar.today)return;
    const id=++generation.current;
    setPending(identity(u.code,item));
    try{
      const {data,error}=await getSupabaseBrowserClient().rpc("finance_routines",{
        p_month:calendar.month,p_unit_code:u.code,
        p_change:{key:item.key,day:item.day,done:!item.done,version:item.version},
      });
      if(id!==generation.current)return;
      if(error?.code==="40001"){
        toast.info("Alguém já alterou essa rotina. A lista será atualizada.");await load();return;
      }
      if(error)throw Error();
      const refreshed=calendarSchema.parse(data);
      const changed=refreshed.units.find(v=>v.code===u.code);
      if(!changed||refreshed.month!==calendar.month)throw Error();
      setCalendar({...calendar,today:refreshed.today,units:calendar.units.map(v=>v.code===u.code?changed:v)});
      toast.success((item.done?"Rotina reaberta em ":"Rotina concluída em ")+u.name+".");
    } catch {
      if(id===generation.current){
        toast.error("Não foi possível confirmar. Confira o histórico antes de repetir.");
        await load();
      }
    } finally {if(id===generation.current)setPending("");}
  }
  const ready=calendar?.month===month+"-01"?calendar:undefined;
  const history=scope==="history";
  const layout="grid min-w-0 gap-4 @4xl:grid-cols-2";
  return <div className="@container space-y-5">
    <section className={panel+" flex flex-wrap items-center justify-between gap-4 p-5"}>
      <div className="max-w-xl">
        <h2 className="font-display text-2xl font-semibold text-[#16362c]">Rotinas financeiras</h2>
        <p className={muted}>Marque o que a equipe já fez na unidade. A marcação só registra a conferência. Pagamentos, envios e fechamento continuam nas respectivas rotinas.</p>
      </div>
      <div className="flex max-w-full flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs font-medium">Competência
          <input className={inputClass+" max-w-48"} type="month" min="2026-12" max={currentMonth} value={month} disabled={!!pending}
            onChange={e=>{
              const value=e.target.value;
              if(value>="2026-12" && value<=currentMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)){
                setMonth(value);setScope(value===currentMonth?"today":"all");
              }
            }}/>
        </label>
        <Button aria-label="Atualizar rotinas e metas" variant="outline" disabled={!!pending} onClick={()=>void load()} className="size-10 rounded-xl">
          <RefreshCw className={pending==="loading"?"animate-spin":""}/>
        </Button>
      </div>
    </section>
    {error?<p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm">{error}</p>:!ready?
      <p role="status" className="py-8 text-center text-sm">Consultando rotinas…</p>:<>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="grid gap-1 text-xs font-medium">Exibir rotinas
          <select aria-label="Exibir rotinas" className={inputClass} value={scope} onChange={e=>setScope(e.target.value as Scope)}>
            {Object.entries(scopes).filter(([key])=>current||key!=="today").map(([key,text])=><option key={key} value={key}>{text}</option>)}
          </select>
        </label>
        <FinanceReportButton disabled={!!pending||!ready.units.some(u=>selectRoutines(u,scope,ready.today).length)}
          report={()=>routineReport(ready.units,scope,ready.today,month,beta)}/>
      </div>
      <div className={ready.units.length>1?layout:"grid"}>
        {ready.units.map(u=>{
          const rows=selectRoutines(u,scope,ready.today);
          const totals=calendarTotals(u.items,ready.today);
          return <section key={u.code} className={panel+" self-start"}>
            <header className="bg-[#143b31] px-5 py-4 text-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-xl font-semibold">{u.name}</h3>
                <span className="text-sm tabular-nums">{totals.done} de {totals.total} concluídas</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/20"><div className="h-full rounded-full bg-[#62dba0]" style={{width:(rate(totals.done,totals.total)??0)+"%"}}/></div>
              <p className="mt-2 text-xs text-white/85">Prazos do mês até {current?dayLabel(ready.today):dayLabel(u.items.at(-1)?.day??ready.today)} · {totals.late} em atraso</p>
            </header>
            {!rows.length&&<p className="p-5 text-sm text-[#526a61]">{history?"Nenhuma alteração registrada neste mês.":"Nenhuma rotina nesta seleção."}</p>}
            <div className="max-h-[34rem] divide-y divide-[#e7ece8] overflow-y-auto">
              {rows.map(i=>{
                const key=identity(u.code,i);
                const late=!i.done&&i.day<ready.today&&!history;
                return <div key={key+"-"+i.version} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className={"text-xs font-medium "+(late?"text-[#9b4d34]":i.done?"text-[#16734d]":"text-[#586963]")}>
                      {dayLabel(i.day)} · {status(i,ready.today,history)}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-[#223d32]">{routineNames[i.key]}</p>
                    {i.at&&<p className={muted+" break-words"}>{i.actor} · {recordTime(i.at)}</p>}
                  </div>
                  {!history&&i.day<=ready.today&&<Button size="sm" variant="outline" className="rounded-xl" disabled={!!pending}
                    aria-label={(i.done?"Reabrir":"Concluir")+" · "+routineNames[i.key]+" · "+u.name+" · "+dayLabel(i.day)}
                    onClick={()=>void toggle(u,i)}>
                    {pending===key?<LoaderCircle className="animate-spin"/>:i.done?<Undo2/>:<Check/>}{i.done?"Reabrir":"Concluir"}
                  </Button>}
                </div>;
              })}
            </div>
          </section>;
        })}
      </div>
      <p className={muted}>Calendário desde 23/12/2026. A lista diária inclui fins de semana. O primeiro dia útil considera segunda a sexta e feriados nacionais fixos. Confira feriados locais e móveis à parte.</p>
      {current?<section className="space-y-3">
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl font-semibold">Acompanhamento atual · {dayLabel(ready.today)}</h2>
          {goals&&<FinanceReportButton report={()=>goalsReport(goals,ready.today,beta)} label="Baixar metas em PDF"/>}
        </div>
        {goals?<div className={goals.length>1?layout:"grid"}>{goals.map(g=><GoalPanel key={g.code} unit={g} beta={beta} goTo={goTo}/>)}</div>
          :<p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm">Metas indisponíveis. Atualize para consultar os indicadores.</p>}
        <div className={panel+" space-y-3 p-5"}>
          <h3 className="flex items-center gap-2 text-sm font-semibold"><CircleCheck className="size-4"/>O que conferir com a equipe</h3>
          <p className={muted}>Registre todas as ações. O indicador de canal só avalia as tentativas salvas no LYVRA. Na ficha, use “Registrar análise” depois de revisar o caso, mesmo quando não houver contato.</p>
          <p className={muted}>Confira os acordos até a quitação, compare a evolução da inadimplência e investigue juros e multas. A meta de encargos evitáveis é zero. Essa classificação exige conferência.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={()=>goTo("analytics")}>Gráficos</Button>
            <Button variant="outline" size="sm" onClick={()=>goTo("agreements")}>Acordos e histórico</Button>
            <Button variant="outline" size="sm" onClick={()=>goTo("closing")}>Fechamento mensal</Button>
          </div>
        </div>
      </section>:<p className={muted}>As metas de cobrança mostram a carteira atual. Para consultá-las, volte ao mês vigente.</p>}
    </>}
  </div>;
}
