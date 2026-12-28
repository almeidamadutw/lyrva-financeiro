import { z } from "zod";
import type { FinanceReport } from "./finance-report-pdf";
import type { OpenBill } from "./payables-import";

const day=z.string().date();
const at=z.string().refine(s=>Number.isFinite(Date.parse(s)));
const n=z.number().int().min(0);
const kind=z.enum(["fixed","variable","unknown"]);
const label=z.string().min(1).max(120);
export const kinds={fixed:"Fixo",variable:"Variável",unknown:"Sem classificação"};
export const unitCode=z.enum(["sorocaba","salto_de_pirapora"]);
const bill=z.object({id:label,supplier:label,category:label,due:day,cents:n.positive(),kind,interestCents:n.nullable(),penaltyCents:n.nullable()});
const paid=z.object({day,category:label,cents:n});
const purchase=z.object({
  id:z.string().uuid(),date:day,status:z.enum(["comprado","recebido"]),reference:label.nullable(),code:label,
  ref:label.nullable(),revision:n,actor:z.string().nullable(),at:at.nullable(),
});
const imported=z.object({actor:z.string(),revision:n,at});
const indicators=["in7","out7","in30","out30"] as const;
const forecast=z.object({today:day,in7:n.nullable(),out7:n.nullable(),in30:n.nullable(),out30:n.nullable()})
  .refine(f=>indicators.some(k=>f[k]!==null)
    && (f.in7===null || f.in30===null || f.in7<=f.in30)
    && (f.out7===null || f.out30===null || f.out7<=f.out30));
const unit=z.object({
  name:z.string(),code:unitCode,paidAt:at.nullable(),paidError:z.boolean(),through:day.nullable(),paidCents:n.nullable(),
  cashCents:z.number().int().nullable(),paidRows:z.array(paid),
  costs:z.array(paid.extend({kind,count:n.positive()})).nullable(),
  forecast:forecast.nullable(),
  forecastAt:at.nullable(),forecastError:z.boolean(),
  position:imported.extend({items:z.array(bill).max(1000)}).nullable(),imports:z.array(imported.extend({count:n})),
  purchases:z.array(purchase),purchasesAt:at.nullable(),purchasesError:z.boolean(),
}).refine(u=>(u.paidCents===null ? !u.paidRows.length && u.costs===null :
  total(u.paidRows)===u.paidCents && (u.costs===null||total(u.costs)===u.paidCents)));
export const payableSchema=z.object({today:day,month:day,units:z.array(unit).min(1).max(2)})
  .refine(d=>new Set(d.units.map(u=>u.code)).size===d.units.length);
export type Payables=z.infer<typeof payableSchema>;
export type PayUnit=z.infer<typeof unit>;
export type Order=z.infer<typeof purchase>;
export type Code=PayUnit["code"];
export type PayChange={action:"position";revision:number;items:OpenBill[]}|{action:"check";revision:number;id:string;ref:string|null};
export const when=(day:string)=>day.split("-").reverse().join("/");
export const atSP=(stamp:string|null)=>stamp?new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"}).format(new Date(stamp)):"Aguardando leitura";
export const spDay=(d=new Date())=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo"}).format(d);
export const money=(value:number|null)=>value===null?"—":(value/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
export const plus=(d:string,n:number)=>new Date(Date.parse(d+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
export function total(rows:{cents:number}[]) {return rows.reduce((s,r)=>s+r.cents,0);}
export function charge(rows:OpenBill[],key:"interestCents"|"penaltyCents") {
  return rows.length && rows.every(r=>r[key]!==null)?rows.reduce((s,r)=>s+(r[key]??0),0):null;
}
export function paidRows(u:PayUnit) {
  return u.costs??u.paidRows.map(r=>({...r,kind:"unknown" as const,count:null}));
}
export function flowFor(u:PayUnit,today:string) {
  const f=u.forecast;
  return f && f.today===today && u.forecastAt && !u.forecastError ? f : null;
}
export function rolledFlow(units:PayUnit[],today:string){
  if(!units.length)return null;
  const r:Record<typeof indicators[number],number|null>={in7:0,out7:0,in30:0,out30:0};
  for (const u of units){
    const f=flowFor(u,today);
    if(!f)return null;
    for (const k of indicators) {
      const amount=f[k], sum=r[k];
      r[k]=amount===null || sum===null ? null : sum+amount;
    }
  }
  return r;
}
export const ranges={all:"Todos os vencimentos",late:"Vencidas",today:"Hoje",week:"Próximos 7 dias",month:"Próximos 30 dias",later:"Após 30 dias"};
export type Range=keyof typeof ranges;
export function matchesDate(date:string,today:string,range:Range) {
  switch(range){
    case "late":return date<today;
    case "today":return date===today;
    case "week":return date>=today&&date<=plus(today,6);
    case "month":return date>=today&&date<=plus(today,29);
    case "later":return date>plus(today,29);
    default:return true;
  }
}
export function findText(value:string,query:string){
  const normalize=(v:string)=>v.normalize("NFD").replace(/\p{M}/gu,"").trim().toLowerCase();
  return normalize(value).includes(normalize(query));
}
export function payableReport(title:string,context:string,columns:string[],rows:string[][],weights:number[]):FinanceReport{
  return {title,subtitle:context,columns,rows,columnWeights:weights,filename:"LYVRA-"+title.replaceAll(" ","-")+"-"+spDay()+".pdf"};
}
