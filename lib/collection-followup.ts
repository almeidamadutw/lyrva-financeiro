import type { CollectionStage } from "./collection-contact";
import type { NoticeStatus } from "./collection-notices";
import { readCents } from "./finance-book.ts";

export const contactChannels = {
  call:"Ligação", whatsapp:"WhatsApp", email:"E-mail", in_person:"Presencial",
};

export const milestones = [
  { days:3, label:"Primeira cobrança", action:"Iniciar contato" },
  { days:7, label:"Segunda cobrança", action:"Retomar cobrança" },
  { days:15, label:"Ligação", action:"Ligar para o paciente" },
  { days:30, label:"Notificação formal", action:"Avaliar notificação formal" },
  { days:45, label:"Proposta", action:"Revisar proposta de renegociação" },
  { days:60, label:"Carta com AR", action:"Conferir histórico e canais de AR" },
  { days:90, label:"Análise jurídica", action:"Revisar documentos e contrato com o jurídico" },
] as const;
export function installmentGroup(n:number) {
  return n===1 ? "Preventiva" : n===2 ? "Intensiva · telefone" : n===3 ? "Notificação e renegociação" : "Recuperação individual";
}

const spDay = new Intl.DateTimeFormat("en-CA", {timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"});
export function localDate(iso:string) {
  return iso.length===10 ? iso : spDay.format(new Date(iso));
}
const dayNumber = (iso:string) => Date.parse(iso+"T00:00:00Z")/86400000;
export const delayDays = (due:string,today:string) => Math.max(0,dayNumber(today)-dayNumber(due));
export function schedule(due:string,eligibleAt:string) {
  return milestones.map(m=>{
    const date=new Date((dayNumber(due)+m.days)*86400000).toISOString().slice(0,10);
    // The source's working-day release is authoritative even across holidays.
    return {...m, date:m.days===3 || date<eligibleAt ? eligibleAt : date};
  });
}

type FollowupInput = {
  today:string; due:string; eligibleAt:string; eligible:boolean; verified:boolean;
  stage:CollectionStage; notice:NoticeStatus; lastDay:string|null;
  reported:boolean; agreedAt:string|null; sibling:boolean; linked:boolean; alertError?:boolean;
};
export function followup(input:FollowupInput) {
  const {today,due,eligibleAt,stage,notice,lastDay,agreedAt}=input;
  const scheduleDates=schedule(due,eligibleAt);
  const idx=scheduleDates.findLastIndex(m=>m.date<=today);
  const released=input.eligible && idx>=0;
  const age=delayDays(due,today);
  const step=released?scheduleDates[idx]:null;
  const band=step?"D+"+step.days+" · "+step.label:"Aguardando 3 dias úteis";
  const result=(label:string,at:string|null=null,planned=false)=>{
    const day=at?localDate(at):null;
    return {age,band,step:step?.days??0,label,at,day,planned,
      dueNow:Boolean(released && input.verified && day && day<=today)};
  };
  if (!released) return result("Contato a partir da liberação",eligibleAt);
  if (stage==="protested" || notice==="protested") return result("Acompanhar protesto");
  if (input.reported) return result("Aguardar confirmação no Clinicorp");
  if (!input.verified) return result("Conferir saldo no Clinicorp");
  if (stage==="promise" && agreedAt) return result("Confirmar pagamento",agreedAt);
  if (agreedAt) return result("Retorno combinado",agreedAt);
  if (notice==="replied") return result("Conferir resposta do paciente");
  if (notice==="protest_sent") return result("Acompanhar encaminhamento");
  if (notice==="protest_pending") return result("Conferir documentação e análise jurídica");
  if (notice==="ar_sent") return result("Acompanhar retorno do AR");
  if (notice==="ar_pending") return result("Conferir canais de AR");
  if (input.alertError) return result("Conferir acordos antes do contato");
  if (input.linked) return result("Consultar acordo existente");
  if (input.sibling) return result("Acompanhar contato em outro boleto");
  if (stage==="negotiation") return result("Definir retorno da negociação");
  if (!step) return result("Aguardar liberação");
  // Show one recommendation, never a backlog of missed contacts. A missed
  // milestone is not evidence of a sent letter or a completed call.
  const next=lastDay && lastDay>=step.date ? scheduleDates[idx+1] : step;
  if (!next) return result("Acompanhar análise individual");
  return result(!lastDay && next.days===7 ? "Iniciar contato" : next.action,next.date,true);
}
export type Followup=ReturnType<typeof followup>;

export const defaultFilters = {
  minDays:"",maxDays:"",minBalance:"",maxBalance:"",balanceScope:"patient",owner:"",
  lastFrom:"",lastTo:"",lastStatus:"",nextFrom:"",nextTo:"",nextStatus:"",step:"",channel:"",
};
export type FollowupFilters=typeof defaultFilters;
export const nextOptions:Record<string,string>={
  due:"Até hoje",late:"Atrasada",today:"Hoje",future:"Futura",none:"Sem data",
};
export const lastOptions:Record<string,string>={
  yes:"Com cobrança",no:"Sem cobrança",
};

export function filterProblem(f:FollowupFilters) {
  if ([f.minDays,f.maxDays].some(s=>s!==""&&!/^\d{1,6}$/.test(s))) return "Use dias inteiros a partir de zero.";
  if (f.minDays && f.maxDays && +f.minDays>+f.maxDays) return "O atraso mínimo supera o máximo.";
  try {
    const min=readCents(f.minBalance),max=readCents(f.maxBalance);
    if (min!==null && max!==null && min>max) return "O saldo mínimo supera o máximo.";
  } catch { return "Informe o saldo em reais, por exemplo 1.250,50."; }
  if (f.lastFrom && f.lastTo && f.lastFrom>f.lastTo) return "Confira as datas da última cobrança.";
  if (f.nextFrom && f.nextTo && f.nextFrom>f.nextTo) return "Confira as datas da próxima ação.";
  return "";
}
type FilterRow = {
  follow:Followup; owner:string; amountCents:number|null;
  eligible:boolean; lastDay:string|null; lastChannel:string|null;
};
export function matchesFollowup(row:FilterRow,f:FollowupFilters,today:string,patientCents:number|null) {
  const {age,step,day,dueNow}=row.follow;
  if (f.owner && row.owner!==f.owner || f.step && step!==Number(f.step)) return false;
  if (f.minDays && age<+f.minDays || f.maxDays && age>+f.maxDays) return false;
  if (f.minBalance.trim() || f.maxBalance.trim()) {
    const cents=f.balanceScope==="patient"?patientCents:row.amountCents;
    if (cents===null || cents<(readCents(f.minBalance)??0) || cents>(readCents(f.maxBalance)??Infinity)) return false;
  }
  if (f.lastStatus || f.lastFrom || f.lastTo || f.channel) {
    if (!row.eligible || f.channel && f.channel!==row.lastChannel) return false;
    if (f.lastStatus==="yes" && !row.lastDay || f.lastStatus==="no" && row.lastDay) return false;
    if (f.lastFrom && (!row.lastDay || row.lastDay<f.lastFrom)) return false;
    if (f.lastTo && (!row.lastDay || row.lastDay>f.lastTo)) return false;
  }
  if (f.nextFrom && (!day || day<f.nextFrom) || f.nextTo && (!day || day>f.nextTo)) return false;
  switch(f.nextStatus) {
    case "due": return dueNow;
    case "today": return dueNow && day===today;
    case "late": return dueNow && !!day && day<today;
    case "future": return !!day && day>today;
    case "none": return !day;
    default: return true;
  }
}
export function followupSummary(f:FollowupFilters) {
  const dates=(from:string,to:string)=>[from&&"de "+from.split("-").reverse().join("/"),to&&"até "+to.split("-").reverse().join("/")].filter(Boolean).join(" ");
  const last=dates(f.lastFrom,f.lastTo),next=dates(f.nextFrom,f.nextTo);
  const scope=f.balanceScope==="patient"?"do paciente na unidade":"do boleto";
  return [
    f.step && (f.step==="0"?"Aguardando prazo":"D+"+f.step),f.owner&&"Responsável "+f.owner,
    f.minDays&&"A partir de "+f.minDays+" dias",f.maxDays&&"Até "+f.maxDays+" dias",
    f.minBalance.trim()&&"Saldo "+scope+" a partir de R$ "+f.minBalance.trim(),
    f.maxBalance.trim()&&"Saldo "+scope+" até R$ "+f.maxBalance.trim(),
    lastOptions[f.lastStatus],last&&"Última cobrança "+last,contactChannels[f.channel as keyof typeof contactChannels],
    f.nextStatus&&"Próxima ação · "+nextOptions[f.nextStatus],next&&"Próxima ação "+next,
  ].filter(Boolean);
}
