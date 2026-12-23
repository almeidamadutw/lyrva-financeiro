import { z } from "zod";
import { managementResult, productionFields, revenueLabel, revenueNotice } from "./finance-book.ts";
import { currency, dateTime, periodName } from "./monthly-closing.ts";
import type { FinanceReport } from "./finance-report-pdf";

const cents = z.number().int().nonnegative();
const date = z.string().date();
const month = date.refine(s => s.endsWith("-01") && s >= "2026-01-01");
const stamp = z.string().refine(s => Number.isFinite(Date.parse(s)));
const code = z.enum(["sorocaba", "salto_de_pirapora"]);
export const practices = {
  sorocaba: { name: "Sorocaba", color: "#087653" },
  salto_de_pirapora: { name: "Salto de Pirapora", color: "#a95827" },
};
export type UnitCode = keyof typeof practices;
const row = z.object({
  ...productionFields, receivedCents:cents.nullable().optional(),
  month, checkedAt: stamp.nullable(), throughDay: date.nullable(),
  closed: z.boolean(), available: z.boolean(), failed: z.boolean(), incomeReview: z.boolean(),
  excludedAccount: z.boolean(), partialHistory: z.boolean(),
  paidCents: cents.nullable(), salesCents: cents.nullable(),
  expenseCents: cents, undatedCents: cents, revenueCents: cents.nullable(),
  extraCostsCents: cents, excludedCents: cents,
  categories: z.array(z.object({ category: z.string().min(1), cents })),
}).refine(r => r.categories.reduce((n, c) => n+c.cents,0) === r.expenseCents &&
  new Set(r.categories.map(c => c.category)).size === r.categories.length &&
  (!r.available || (r.paidCents != null && r.checkedAt != null && r.throughDay?.slice(0,7) === r.month.slice(0,7))));

const index = (iso: string) => (Number(iso.slice(0,4))-2026)*12 + Number(iso.slice(5,7));
export const dreSchema = z.object({
  month, readAt: stamp, today: date,
  units: z.array(z.object({ code, months: z.array(row).min(1).max(12) })).min(1).max(2),
}).refine(data => data.month <= data.today && new Set(data.units.map(u=>u.code)).size === data.units.length &&
  data.units.every(u => u.months.length === Math.min(12,index(data.month)) &&
    u.months.every((m,i) => index(m.month) === index(data.month)-u.months.length+1+i)));
export type DreData = z.infer<typeof dreSchema>;
export type DreMonth = z.infer<typeof row>;
export type DreUnit = DreData["units"][number];

export const metricNames = {
  costs: "Gastos por competência", revenue: "Receita por competência", profit: "Resultado líquido", margin: "Margem líquida",
  received: "Entradas de caixa", paid: "Despesas pagas", cash: "Resultado de caixa",
};
export type Metric = keyof typeof metricNames;
export const percent = (n: number) => n.toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})+"%";
export const money = (value: number | null) => value == null ? "Pendente" : currency(value);
export const ratio = (value: number | null) => value == null ? "—" : percent(value);
export const monthLabel = (iso: string) => iso.slice(5,7)+"/"+iso.slice(0,4);

export function position(r: DreMonth, today: string) {
  const basis = r.available ? r : null;
  const {costs,profit,margin} = managementResult(basis,!r.failed && !r.incomeReview);
  const current = r.month.slice(0,7) === today.slice(0,7);
  const caveats: string[] = [];
  if (!r.available) caveats.push("Aguardando a importação do Clinicorp.");
  else {
    if (r.incomeReview) caveats.push("Entradas divergentes entre os relatórios do Clinicorp.");
    else if (r.failed) caveats.push("Atualização incompleta. Confira a última leitura.");
    if (r.partialHistory) caveats.push("Histórico de pagamentos incompleto.");
    if (r.undatedCents) caveats.push(currency(r.undatedCents)+" pagos sem competência, fora do resultado.");
    if (r.excludedAccount) caveats.push("Lançamento profissional externo excluído.");
    if (costs === null) caveats.push("As exclusões superam as despesas. Revise os ajustes.");
  }
  const revenue=r.revenueCents;
  const received=r.available && !r.failed && !r.incomeReview ? r.receivedCents??null : null;
  const paid=r.available ? r.paidCents : null;
  const cash=received!==null && paid!==null ? received-paid : null;
  const notes=[...caveats];
  if (r.available && revenue===null) notes.push(revenueNotice(r)||"Receita por competência pendente.");
  if (revenue===0) notes.push("Receita zero. Margem não calculável.");
  return {
    revenue, expenses:basis?.expenseCents??null, extra:basis?.extraCostsCents??null, excluded:basis?.excludedCents??null,
    costs, profit, margin, current, partial: current || caveats.length>0, notes,
    received,paid,cash,sales:r.available?r.salesCents:null,
  };
}

type Position = ReturnType<typeof position>;
export function combined(items: Position[]) {
  // A missing value in one practice must never imply zero in the network.
  function sum(key:"costs"|"profit"|"expenses"|"revenue"|"extra"|"excluded"|"paid"|"received"|"cash"|"sales") {
    let total=0;
    for (const item of items) {
      const n=item[key];
      if (n===null) return null;
      total+=n;
    }
    return total;
  }
  const revenue=sum("revenue"), profit=sum("profit");
  return {
    revenue, profit, margin:profit!==null && revenue ? 100*profit/revenue : null,
    expenses:sum("expenses"), extra:sum("extra"), excluded:sum("excluded"), costs:sum("costs"), paid:sum("paid"),
    received:sum("received"),cash:sum("cash"),sales:sum("sales"),
    current:items.some(i=>i.current), partial:items.some(i=>i.partial), notes:[] as string[],
  };
}

export function variation(now:number|null,previous:number|null) {
  return now===null || previous===null || previous===0 ? null : (now-previous)*100/previous;
}

// These headings are only a presentation layer. Keep every original category
// visible, never infer tax deductions or capitalize a purchase based on its name.
const groups = [
  ["Atendimento e laboratório", ["laboratorio","laboratorios","honorarios dentistas","materiais odontologicos","material odontologico"]],
  ["Equipe e encargos", ["salarios e encargos","folha de pagamento","fgts","inss","comissoes","salarios","ferias","vale transporte","vale alimentacao"]],
  ["Estrutura e operação", ["aluguel","aluguel e condominio","iptu","agua","energia","luz","internet","telefone","materiais de uso e consumo","materiais","limpeza","manutencao tecnica","equipamentos e manutencao","equipamento odontologico","equipamentos odontologicos"]],
  ["Administração", ["honorarios contador","contabilidade","software","servicos administrativos"]],
  ["Marketing e divulgação", ["marketing","marketing e divulgacao","marketing offline","publicidade"]],
  ["Financeiro e impostos", ["tarifa de boletos","despesas financeiras e impostos","impostos","tarifas bancarias","juros"]],
] as const;
const normalize = (s:string) => s.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().trim().replace(/\s+/g," ");
const groupIndex = new Map<string,string>(groups.flatMap(([title,keys])=>keys.map(k=>[k,title] as const)));
const heading = (label:string) => groupIndex.get(normalize(label)) ?? "Outras categorias";
const total = (values:(number|null)[]) => values.some(v=>v===null) ? null : values.reduce<number>((n,v)=>n+(v??0),0);
const withTotal = (values:(number|null)[]) => values.length>1 ? [...values,total(values)] : values;

export function breakdown(rows:DreMonth[]) {
  const labels=[...new Set(rows.flatMap(r=>r.categories.map(c=>c.category)))];
  const lookup=rows.map(r=>new Map(r.categories.map(c=>[c.category,c.cents])));
  const lines=labels.map(label=>({
    label, group:heading(label), values:withTotal(rows.map((r,i)=>r.available ? lookup[i].get(label)??0 : null)),
  }));
  const rank=(a:{values:(number|null)[]},b:{values:(number|null)[]})=>(b.values.at(-1)??0)-(a.values.at(-1)??0);
  return [...new Set(lines.map(line=>line.group))].map(label=>{
    const details=lines.filter(line=>line.group===label).sort((a,b)=>rank(a,b)||a.label.localeCompare(b.label,"pt-BR"));
    return {label,details,values:details[0].values.map((_,i)=>total(details.map(line=>line.values[i])))};
  }).sort(rank);
}

export function statement(units:DreUnit[],today:string) {
  const rows=units.map(u=>u.months.at(-1)!);
  const positions=rows.map(r=>position(r,today));
  const columns:string[]=units.map(u=>practices[u.code].name);
  if(positions.length>1) {
    positions.push(combined(positions));
    columns.push("Consolidado");
  }
  const line=(label:string,key:"expenses"|"revenue"|"extra"|"excluded"|"costs"|"profit"|"margin"|"received"|"paid"|"cash"|"sales")=>({
    label,key,values:positions.map(p=>p[key]),
  });
  return {positions,columns,rows,groups:breakdown(rows),cashLines:[
    line("Entradas do Clinicorp","received"),line("Saídas do Clinicorp","paid"),line("Resultado de caixa","cash"),
    line("Vendas do mês · referência","sales"),
  ],lines:[
    line("Receita reconhecida","revenue"),line("Despesas da competência","expenses"),
    line("Custos adicionais","extra"),line("Exclusões das despesas","excluded"),
    line("Gastos após ajustes","costs"),line("Resultado líquido","profit"),line("Margem líquida","margin"),
  ]};
}

export function seriesFor(units:DreUnit[],today:string,metric:Metric,limit:number,category="") {
  return units.map(u=>({code:u.code,...practices[u.code],points:u.months.slice(-limit).map(r=>{
    const pos=position(r,today);
    const value=category && metric==="costs" ? (r.available ? r.categories.find(c=>c.category===category)?.cents??0 : null) : pos[metric];
    return {month:r.month,value,partial:["paid","received","cash"].includes(metric) ? pos.current||r.failed||!r.available : pos.partial};
  })}));
}

export function drePdf(data:DreData,units:DreUnit[],limit:number,beta:boolean): FinanceReport {
  const {columns,rows,positions,groups,lines,cashLines}=statement(units,data.today);
  const sub: string[]=[
    periodName(data.month)+" · Posição atual · "+dateTime(data.readAt)+" (São Paulo)",
    "Caixa = entradas menos saídas. A receita automática inclui somente serviços marcados como executados, pelo valor com desconto.",
    "Gastos = despesas da competência + custos adicionais - exclusões. Margem = resultado / receita reconhecida.",
    "Valores pagos sem competência ficam fora do resultado. Confira as versões salvas em Fechamento mensal.",
  ];
  if(positions.some(p=>p.current)) sub.push("Mês em andamento até "+data.today.split("-").reverse().join("/")+".");
  units.forEach((u,i)=>{
    sub.push(columns[i]+" · "+(rows[i].closed?"Mês fechado, posição atual":"Mês aberto")+" · "+dateTime(rows[i].checkedAt)+" · "+revenueLabel(rows[i]));
    if(positions[i].notes.length) sub.push(positions[i].notes.join(" "));
  });
  const matrix=[...cashLines,...lines].map(line=>[line.label,...line.values.map(line.key==="margin"?ratio:money)]);
  const evolution:string[][]=[];
  const monthly=units[0].months.slice(-limit);
  monthly.forEach((r,i)=>{
    const reports=units.map(u=>u.months.slice(-limit)[i]);
    const pos=reports.map(m=>position(m,data.today));
    if(pos.length>1)pos.push(combined(pos));
    for(const metric of ["received","cash","revenue","costs","profit","margin"] as const) {
      evolution.push([monthLabel(r.month)+" · "+metricNames[metric],...pos.map((p,j)=>{
        const cashMetric=metric==="received"||metric==="cash";
        const partial=cashMetric?p.current||p[metric]===null:p.partial;
        const override=metric==="revenue" && (reports[j]?[reports[j]]:reports).some(m=>m.revenueSource==="manual");
        return (metric==="margin"?ratio(p[metric]):money(p[metric]))+(partial?" *":"")+(override?" (ajuste)":"");
      })]);
    }
  });
  return {
    summary:true, filename:(beta?"beta-":"")+"lyvra-dre-"+(units.length===2?"comparativo":units[0].code)+"-"+data.month.slice(0,7)+".pdf",
    title:(beta?"BETA · Dados fictícios · ":"")+"DRE mensal gerencial",
    columns:["Indicador",...columns],subtitle:sub.join("\n"),
    rows:[...matrix,["Pagas sem competência",...withTotal(rows.map(r=>r.available?r.undatedCents:null)).map(money)],
      ...groups.flatMap(g=>[["Grupo · "+g.label,...g.values.map(money)],...g.details.map(d=>["  "+d.label,...d.values.map(money)])])],
    supplement:{title:"Evolução mensal",subtitle:"* Período em curso ou com ressalvas. Valores pendentes não entram em totais incompletos.\nA margem consolidada usa o resultado e a receita totais.",rows:evolution},
  };
}
