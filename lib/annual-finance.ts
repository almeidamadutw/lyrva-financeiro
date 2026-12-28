import { dateTime, periodName } from "./monthly-closing.ts";
import { combined, dreSchema, money, monthLabel, position, practices, ratio } from "./monthly-dre.ts";
import type { DreData, DreMonth, Metric, UnitCode } from "./monthly-dre.ts";
import type { FinanceReport } from "./finance-report-pdf";

export const annualLabels = {
  received:"Entradas de caixa", paid:"Saídas de caixa", cash:"Resultado de caixa",
  revenue:"Receita por competência", costs:"Gastos por competência", profit:"Resultado líquido", margin:"Margem líquida",
} satisfies Record<Metric,string>;
export const annualMetrics = Object.keys(annualLabels) as Metric[];
export const isCash = (metric:Metric) => ["received","paid","cash"].includes(metric);
export const measure = (metric:Metric,n:number|null) => metric==="margin"?ratio(n):money(n);
export const shortMonth = (date:string) => periodName(date).split(" ")[0];

type Position=ReturnType<typeof position>;
const scopeCodes:Record<string,UnitCode>={sorocaba:"sorocaba",salto:"salto_de_pirapora"};

// monthly_dre is a trailing window. Slice the calendar year before any
// comparison or aggregation, including when the server sends last year's rows.
export function readAnnual(raw:unknown,requested:string,unit:string) {
  const parsed=dreSchema.safeParse(raw);
  if(!parsed.success||parsed.data.month!==requested) return null;
  const year=requested.slice(0,4);
  const {today,readAt}=parsed.data;
  const units=parsed.data.units.filter(u=>unit==="todas"||u.code===scopeCodes[unit])
    .map(u=>({...u,months:u.months.filter(m=>m.month.slice(0,4)===year)}));
  if(!units.length||units.some(u=>u.months.length!==Number(requested.slice(5,7)))) return null;
  // Reject a response that could lose cents in any of the selectable
  // accumulations before it reaches the screen or an export.
  const values=units.flatMap(u=>u.months.map(m=>position(m,today)));
  if(annualMetrics.some(k=>k!=="margin"&&
    !Number.isSafeInteger(values.reduce((n,p)=>n+Math.abs(p[k]??0),0))))return null;
  return {units,month:requested,today,readAt};
}

function monthPosition(m:DreMonth,today:string) {
  const p=position(m,today);
  if(m.available && !m.failed && !m.incomeReview && p.received===null)
    p.notes.push("O Clinicorp ainda não confirmou as entradas do mês.");
  return p;
}

function section(code:string,name:string,color:string,values:Position[],closed:boolean[]) {
  return {
    code,name,color,values,closed,totals:combined(values),
    closedCount:closed.filter(Boolean).length,
    pending:values.filter(p=>p.profit===null||p.cash===null).length,
  };
}

export function annualSummary(data:DreData,through=data.month) {
  const year=data.month.slice(0,4);
  if (!through.startsWith(year+"-")||!data.units[0].months.some(m=>m.month===through))
    throw new RangeError("Mês fora do ano consultado.");
  const units=data.units.map(u=>({...u,months:u.months.filter(m=>m.month.startsWith(year+"-")&&m.month<=through)}));
  const months=units[0].months.map(m=>m.month);
  if(months.length!==Number(through.slice(5,7))||units.some(u=>u.months.length!==months.length ||
    u.months.some((m,i)=>m.month!==months[i]))) throw new RangeError("A sequência de meses está incompleta.");
  const sections=units.map(u=>section(u.code,practices[u.code].name,practices[u.code].color,
    u.months.map(m=>monthPosition(m,data.today)),u.months.map(m=>m.closed)));
  if(sections.length===2) {
    const values=months.map((_,i)=>combined(sections.map(s=>s.values[i])));
    sections.push(section("all","Consolidado","#395c97",values,months.map((_,i)=>sections.every(s=>s.closed[i]))));
  }
  const issues=units.flatMap((u,index)=>{
    const grouped=new Map<string,string[]>();
    u.months.forEach((m,i)=>{
      const notes=[...sections[index].values[i].notes];
      if(m.revenueSource==="manual")notes.push("Receita ajustada pela gestão.");
      for(const note of notes)grouped.set(note,[...(grouped.get(note)??[]),m.month]);
    });
    return [...grouped].map(([note,dates])=>({unit:practices[u.code].name,note,dates}));
  });
  const current=through.slice(0,7)===data.today.slice(0,7);
  const period=months.length===1?"Janeiro de "+year:"Janeiro a "+periodName(through);
  return {
    readAt:data.readAt,year,through,today:data.today,months,units,sections,issues,current,
    period:period+(current?" · até "+data.today.split("-").reverse().join("/"):""),
    automatic:units.some(u=>u.months.some(m=>m.revenueSource==="clinicorp")),
    empty:sections.every(s=>s.values.every(p=>annualMetrics.every(metric=>p[metric]===null))),
  };
}
export type Annual=ReturnType<typeof annualSummary>;
export type AnnualSection=Annual["sections"][number];

export function trendFor(annual:Annual,metric:Metric,cumulative:boolean,consolidated:boolean) {
  const groups=annual.sections.filter(s=>s.code==="all"?consolidated:!consolidated||annual.units.length===1);
  return groups.map(({code,name,color,values})=>({
    code,name,color,points:annual.months.map((month,i)=>{
      const p=cumulative?combined(values.slice(0,i+1)):values[i];
      return {month,value:p[metric],partial:p.partial};
    }),
  }));
}

export function issuePeriod(dates:string[],annual:Annual) {
  return dates.length===annual.months.length && dates.length>1
    ? "Todo o período"
    : dates.map(m=>shortMonth(m).slice(0,3)).join(", ");
}

export function annualPdf(annual:Annual,beta:boolean):FinanceReport {
  const {sections,months,units}=annual;
  const sub=[
    annual.period+" · Posição atual de "+dateTime(annual.readAt)+" (São Paulo).",
    "Entradas e saídas seguem a data do movimento. Receita e gastos seguem a competência, com os ajustes da gestão.",
    "O caixa é a diferença entre entradas e saídas. A margem usa o resultado líquido e a receita do período.",
    "Valores ausentes deixam o indicador acumulado pendente. O traço indica margem indisponível.",
    "* Mês em andamento ou com ressalvas. Veja as observações na posição mensal.",
    ...(annual.automatic?["A receita automática usa os serviços registrados como executados no Clinicorp. Confira se faltam baixas."]:[]),
  ];
  const line=(name:string,month:string,p:Position)=>[
    name+"\n"+month+(p.partial?" *":""),...annualMetrics.map(key=>measure(key,p[key])),
  ];
  const rows=sections.map(s=>line(s.name,"Acumulado",s.totals));
  const detail:string[][]=[];
  for(const s of sections){
    s.values.forEach((p,i)=>detail.push(line(s.name,monthLabel(months[i])+" · "+(s.closed[i]?"Fechado":"Aberto"),p)));
  }
  const notes=annual.issues.map(x=>x.unit+" · "+issuePeriod(x.dates,annual)+" · "+x.note);
  return {
    title:(beta?"BETA · Dados fictícios · ":"")+"Painel financeiro anual",
    subtitle:sub.join("\n"),summary:true,
    filename:(beta?"beta-":"")+"lyvra-anual-"+(units.length>1?"comparativo":units[0].code)+"-"+annual.through.slice(0,7)+".pdf",
    columns:["Unidade e período","Entradas","Saídas","Resultado de caixa","Receita","Gastos","Resultado líquido","Margem"],
    columnWeights:[116,97,97,104,97,97,103,65],
    rows,
    supplement:{title:"Posição mensal",subtitle:notes.length?notes.join("\n"):"Valores por mês e unidade.",rows:detail},
  };
}
