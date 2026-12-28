import { z } from "zod";
import { dateTime } from "./monthly-closing.ts";
import { money, monthLabel, practices } from "./monthly-dre.ts";
import type { FinanceReport } from "./finance-report-pdf";

export const arrearsFields={
  openingCents:"Saldo inicial",newCents:"Novos atrasos",recoveredCents:"Recebido",
  renegotiatedCents:"Renegociações",discountCents:"Descontos",cancelledCents:"Cancelamentos",
  adjustmentCents:"Ajustes",closingCents:"Saldo final",
};
export type ArrearsKey=keyof typeof arrearsFields;
export const arrearsKeys=Object.keys(arrearsFields) as ArrearsKey[];
export const phases={
  missing:"Sem leitura",future:"Futuro",partial:"Parcial",live:"Em curso",closed:"Encerrado",
};
const day=z.string().date();
const stamp=z.string().refine(s=>Number.isFinite(Date.parse(s)));
const count=z.number().int().nonnegative().nullable();
const base=z.object({
  month:day,state:z.enum(["missing","future","partial","live","closed"]),
  asOf:stamp.nullable(),warning:z.string().nullable(),unverified:count,
  openingCents:count,newCents:count,recoveredCents:count,
  renegotiatedCents:count,discountCents:count,cancelledCents:count,
  adjustmentCents:z.number().int().nullable(),closingCents:count,
});
export type ArrearsMonth=z.infer<typeof base>;

function reconciled(m:ArrearsMonth) {
  if(m.state==="future"||m.state==="missing")
    return m.asOf===null&&m.unverified===null&&arrearsKeys.every(k=>m[k]===null);
  if(m.asOf===null||m.unverified===null||m.closingCents===null)return false;
  if(m.state==="partial")return arrearsKeys.every(k=>k==="closingCents"||m[k]===null);
  if(arrearsKeys.some(k=>m[k]===null))return false;
  return BigInt(m.openingCents!)+BigInt(m.newCents!)-BigInt(m.recoveredCents!)
    -BigInt(m.renegotiatedCents!)-BigInt(m.discountCents!)-BigInt(m.cancelledCents!)
    +BigInt(m.adjustmentCents!)===BigInt(m.closingCents);
}

const schema=z.object({
  year:z.number().int().min(2026),today:day,readAt:stamp,
  units:z.array(z.object({code:z.enum(["sorocaba","salto_de_pirapora"]),months:z.array(base.refine(reconciled)).length(12)})).min(1).max(2),
}).refine(d=>new Set(d.units.map(u=>u.code)).size===d.units.length &&
  d.units.every(u=>u.months.every((m,i)=>{
    const previous=u.months[i-1]?.closingCents;
    return m.month===d.year+"-"+String(i+1).padStart(2,"0")+"-01" &&
      (m.month>d.today)===(m.state==="future") &&
      (m.state!=="live"||m.month.slice(0,7)===d.today.slice(0,7)) &&
      (m.state!=="closed"||m.month.slice(0,7)<d.today.slice(0,7)) &&
      (previous==null||m.openingCents===null||m.openingCents===previous);
  })));
export type ArrearsData=z.infer<typeof schema>;

export function readArrears(payload:unknown,year:number,unit:string) {
  const parsed=schema.safeParse(payload);
  if(!parsed.success||parsed.data.year!==year)return null;
  const code=unit==="salto"?"salto_de_pirapora":unit;
  const units=parsed.data.units.filter(u=>unit==="todas"||u.code===code);
  // Check the bound before rendering, including possible partial ranges that
  // contain only positive or only negative adjustments.
  const rows=units.flatMap(u=>u.months);
  for(const k of [...arrearsKeys,"unverified"] as const){
    if(!Number.isSafeInteger(rows.reduce((n,r)=>n+Math.abs(r[k]??0),0)))return null;
  }
  return units.length?{...parsed.data,units}:null;
}

function sum(rows:ArrearsMonth[],field:ArrearsKey|"unverified") {
  if(!rows.length)return null;
  let value=0;
  for(const r of rows) {
    const amount=r[field];
    if(amount===null)return null;
    value+=amount;
  }
  return value;
}

// Across months, only flows are additive. Across practices, both opening and
// closing balances are additive for the same cut of the calendar.
function combine(rows:ArrearsMonth[],acrossTime:boolean) {
  return Object.fromEntries(arrearsKeys.map(k=>{
    if(acrossTime&&k==="openingCents")return [k,rows[0]?.openingCents??null];
    if(acrossTime&&k==="closingCents")return [k,rows.at(-1)?.closingCents??null];
    return [k,sum(rows,k)];
  })) as Record<ArrearsKey,number|null>;
}

function consolidate(a:ArrearsMonth,b:ArrearsMonth):ArrearsMonth {
  const state=(["future","missing","partial","live","closed"] as const)
    .find(x=>x===a.state||x===b.state)!;
  return {month:a.month,state,warning:null,
    asOf:a.asOf&&b.asOf?(Date.parse(a.asOf)<Date.parse(b.asOf)?a.asOf:b.asOf):null,
    unverified:sum([a,b],"unverified"),...combine([a,b],false)};
}

function section(code:string,name:string,color:string,rows:ArrearsMonth[]) {
  const actual=rows.filter(r=>r.state!=="future");
  const total=combine(actual,true);
  const last=actual.at(-1);
  return {code,name,color,rows,total,actual,last,
    complete:actual.filter(m=>m.state==="closed"||m.state==="live").length};
}
export type ArrearsSection=ReturnType<typeof section>;

export function arrearsSummary(data:ArrearsData,from=1,to=12) {
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||to>12||from>to)
    throw new RangeError("Revise o período do painel.");
  const sections=data.units.map(u=>section(u.code,practices[u.code].name,practices[u.code].color,u.months.slice(from-1,to)));
  if(sections.length===2)sections.push(section("all","Consolidado","#355d96",
    sections[0].rows.map((m,i)=>consolidate(m,sections[1].rows[i]))));
  const base=sections[0].rows;
  const period=monthLabel(base[0].month)+(base.length>1?" a "+monthLabel(base.at(-1)!.month):"");
  const warnings=sections.filter(s=>s.code!=="all").flatMap(s=>{
    const groups=new Map<string,string[]>();
    for(const r of s.rows){
      const note=r.warning||(
        r.state==="missing"?"Sem registro da carteira neste mês.":
        r.state==="partial"?"Apenas o saldo final foi confirmado. Falta base para os movimentos.":"");
      const review=r.unverified&&(!r.warning||r.state==="partial")
        ?"Títulos em conferência ficam fora do saldo. Veja a quantidade no histórico mensal.":"";
      for(const text of [note,review]){
        if(text)groups.set(text,[...(groups.get(text)??[]),monthLabel(r.month)]);
      }
    }
    return Array.from(groups,([note,months])=>({name:s.name,note,months}));
  });
  return {sections,period,warnings,year:data.year,readAt:data.readAt,from,to,
    future:!sections[0].actual.length,
    hasData:sections.some(s=>s.rows.some(row=>row.closingCents!==null))};
}
export type ArrearsSummary=ReturnType<typeof arrearsSummary>;

export function arrearsTrend(data:ArrearsSummary,key:ArrearsKey,consolidated:boolean) {
  return data.sections.filter(s=>s.code==="all"?consolidated:!consolidated||data.sections.length===1)
    .map(s=>({code:s.code,name:s.name,color:s.color,points:s.actual.map(row=>({
      month:row.month,value:row[key],partial:row.state!=="closed"||!!row.unverified,
    }))}));
}

export function arrearsReport(data:ArrearsSummary,beta:boolean):FinanceReport {
  const title=(beta?"BETA · Dados fictícios · ":"")+"Inadimplência anual";
  const notes=[
    data.period+" · Posição consultada em "+dateTime(data.readAt)+" (São Paulo).",
    "Saldo final = saldo inicial + novos atrasos - recebidos - renegociações - descontos - cancelamentos + ajustes.",
    "Somente recebimentos confirmados representam recuperação em dinheiro. Ajustes têm sinal e não são caixa.",
    "O acumulado usa o primeiro saldo inicial e o último saldo final do período decorrido. Meses futuros ficam de fora.",
    "A carteira pode omitir títulos que entraram e saíram entre as leituras. No consolidado, a data é a da leitura mais antiga.",
    ...data.warnings.map(w=>w.name+" · "+w.months.join(", ")+" · "+w.note),
  ];
  const rows=data.sections.flatMap(s=>[
    ...(s.last?[[s.name+"\nAcumulado até "+monthLabel(s.last.month),...arrearsKeys.map(k=>money(s.total[k]))]]:[]),
    ...s.rows.map(r=>[[s.name,monthLabel(r.month)+" · "+phases[r.state],
      r.asOf&&dateTime(r.asOf),r.unverified?"Em conferência · "+r.unverified:""].filter(Boolean).join("\n"),
      ...arrearsKeys.map(k=>r.state==="future"?"—":money(r[k]))]),
  ]);
  return {
    title,subtitle:notes.join("\n"),summary:true,rows,
    columns:["Unidade e mês","Inicial","Novos atrasos","Recebido","Renegociado","Descontos","Cancelado","Ajustes","Final"],
    columnWeights:[121,85,85,85,85,76,76,76,85],
    filename:(beta?"beta-":"")+"lyvra-inadimplencia-"+(data.sections.length>1?"comparativo":data.sections[0].code)
      +"-"+data.year+"-"+data.from+"-"+data.to+".pdf",
  };
}
