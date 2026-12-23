import { z } from "zod";

export const routineNames = {
  payables:"Conferir contas a pagar",
  receivables:"Conferir contas a receber",
  collections:"Executar a régua de cobrança",
  history:"Atualizar o histórico de todos os atendimentos",
  weekly_review:"Analisar inadimplentes e revisar quem tem dois ou mais vencidos",
  week_ahead:"Conferir vencimentos dos próximos 7 dias",
  weekly_results:"Apresentar os resultados da semana",
  opening:"Registrar o saldo inicial do mês",
  monthly_outlook:"Conferir vencimentos dos próximos 30 dias",
  report:"Apresentar o fechamento do mês anterior à direção",
  closing:"Conferir e fechar o financeiro do mês",
} as const;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.number().int().nonnegative();
const code = z.enum(["sorocaba", "salto_de_pirapora"]);
const event = z.object({
  day, key:z.enum(Object.keys(routineNames) as [keyof typeof routineNames,...(keyof typeof routineNames)[]]),
  done:z.boolean(), version:count, at:z.string().nullable(), actor:z.string().nullable(),
});
const unitSchema = z.object({
  id:count, code, name:z.string(), firstBusiness:day, items:z.array(event), history:z.array(event),
});
export const calendarSchema = z.object({month:day,today:day,units:z.array(unitSchema).min(1)});
export const goalsSchema = z.object({units:z.array(z.object({
  code, eligible:count, followed:count, multiple:count, reviewedWeek:count, over90:count,
  reviewed90:count, attempts:count, missingChannel:count, awaiting:count,
}).refine(g=>g.followed<=g.eligible && g.multiple<=g.eligible && g.over90<=g.eligible
  && g.reviewedWeek<=g.multiple && g.reviewed90<=g.over90 && g.missingChannel<=g.attempts)).min(1)});
export type RoutineUnit=z.infer<typeof unitSchema>;
export type RoutineItem=z.infer<typeof event>;
export type Calendar=z.infer<typeof calendarSchema>;
export type Goal=z.infer<typeof goalsSchema>["units"][number];
export type Scope="today"|"late"|"open"|"all"|"done"|"history";
export const dayLabel=(iso:string)=>iso.split("-").reverse().join("/");
export function recordTime(value:string|null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"}).format(new Date(value));
}
export const spToday=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo"}).format(new Date());
export function goalRows(g:Goal) {
  return [
    ["Pacientes acompanhados",g.followed,g.eligible,"Pacientes liberados com ação registrada em um título aberto."],
    ["Dois ou mais vencidos",g.reviewedWeek,g.multiple,"Com análise registrada nesta semana, desde segunda-feira."],
    ["Mais de 90 dias",g.reviewed90,g.over90,"Com análise registrada no próprio título a partir do 91º dia."],
    ["Contatos com canal",g.attempts-g.missingChannel,g.attempts,"Contatos e tentativas registrados no mês com canal informado."],
  ] as const;
}
export function rate(done:number,total:number) {
  if (!total) return null;
  return done===total ? 100 : Math.min(99.9,Math.round(1000*done/total)/10);
}

export function formatRate(n:number,total:number) {
  const pct=rate(n,total);
  return pct===null?"Sem casos":n+" de "+total+" · "+pct.toLocaleString("pt-BR")+"%";
}

export function selectRoutines(u:RoutineUnit,scope:Scope,today:string) {
  if (scope==="history") return u.history;
  return u.items.filter(item=>{
    switch(scope){
      case "today": return item.day===today;
      case "late": return item.day<today && !item.done;
      case "open": return item.day<=today && !item.done;
      case "done": return item.done;
      case "all": return true;
    }
  });
}
export function calendarTotals(items:RoutineItem[],today:string) {
  const due=items.filter(i=>i.day<=today);
  return {total:due.length,done:due.filter(i=>i.done).length,
    late:due.filter(i=>!i.done && i.day<today).length};
}
export function status(item:RoutineItem,today:string,history=false) {
  if (history) return item.done?"Concluída":"Reaberta";
  return item.done?"Concluída":item.day>today?"Agendada":item.day===today?"Para hoje":"Em atraso";
}
