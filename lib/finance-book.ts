import { z } from "zod";

const value = z.number().int().nonnegative();
const date = z.string().date();
const flow = z.object({
  incomeReview:z.object({summaryCents:value,flowCents:value}).optional(),
  excludedAccount:z.literal(true).optional(),
  salesCents:value, inCents:value, outCents:value, forecastInCents:value, forecastOutCents:value,
  methods:z.record(z.string(),value.nullable()),
  days:z.array(z.object({day:date,inCents:value,outCents:value})),
  expenses:z.array(z.object({day:date,category:z.string(),competence:date.nullable(),cents:value})),
});
// Optional for reports saved before automatic revenue was introduced.
export const productionFields = {
  revenueSource:z.enum(["clinicorp","manual","pending"]).optional(),
  automaticRevenueCents:value.nullable().optional(), procedureCount:value.optional(),
  revenueIssue:z.enum(["loading","invalid","empty","stale"]).nullable().optional(),
};
export const basisSchema = z.object({
  ...productionFields,
  periods:value, expected:value, expenseCents:value, undatedCents:value,
  revision:value, openingCents:z.number().int().nullable(), revenueCents:value.nullable(),
  extraCostsCents:value, excludedCents:value, note:z.string().nullable(),
});
export const bookSchema = z.object({
  cutoffPending:z.boolean().optional(),
  source:flow.nullable(), checkedAt:z.string().nullable(), throughDay:date.nullable(), failed:z.boolean(),
  basis:basisSchema.nullable(),
});
export type Book = z.infer<typeof bookSchema>;
export type Basis = z.infer<typeof basisSchema>;
export type Flow = z.infer<typeof flow>;

type Revenue = Pick<Basis,"revenueSource"|"revenueCents"|"procedureCount"|"revenueIssue">;

export function revenueLabel(b:Revenue) {
  if (b.revenueSource==="manual") return "Ajuste manual da gestão";
  if (b.revenueSource==="clinicorp") {
    const n=b.procedureCount??0;
    return "Clinicorp · "+n+(n===1?" procedimento executado":" procedimentos executados");
  }
  return b.revenueSource==="pending" ? "Receita por competência pendente" : "Base da versão salva";
}

export function revenueNotice(b:Revenue) {
  if (!b.revenueIssue) return "";
  return {
    loading:"O histórico de procedimentos ainda está sendo carregado.",
    invalid:"Há dados incompletos ou duplicados nos procedimentos do Clinicorp.",
    stale:"A sincronização dos procedimentos está desatualizada.",
    empty:"Nenhuma execução registrada no mês. Confira as baixas dos procedimentos no Clinicorp.",
  }[b.revenueIssue];
}

// Only explicit overrides belong in a new review. Saving other fields must
// never convert an automatically refreshed amount into a fixed monthly value.
export function manualRevenue(b:Revenue) {
  return !b.revenueSource || b.revenueSource==="manual" ? b.revenueCents : null;
}

export function readCents(input:string, negative=false) {
  const s=input.trim().replace(/^R\$\s*/i,"");
  if (!s) return null;
  if (!/^-?(?:\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})(?:,\d{1,2})?$/.test(s) || (!negative && s.startsWith("-")))
    throw new Error("Use valores em reais, como 1.250,50. Apenas o saldo inicial aceita valor negativo.");
  const [integer,fraction=""] = s.replaceAll(".","").replace("-","").split(",");
  return (Number(integer)*100 + Number(fraction.padEnd(2,"0"))) * (s.startsWith("-")?-1:1);
}

export function byCategory(rows:Flow["expenses"]) {
  const map=new Map<string,number>();
  for (const row of rows) map.set(row.category,(map.get(row.category)??0)+row.cents);
  return [...map].map(([category,cents])=>({category,cents}))
    .sort((a,b)=>b.cents-a.cents||a.category.localeCompare(b.category,"pt-BR"));
}

// The cash book and competence figures are distinct. Clinicorp sales are a
// reference only. Without recognized revenue there is no profit calculation.
export function managementResult(
  b: Pick<Basis,"revenueCents"|"expenseCents"|"extraCostsCents"|"excludedCents"> | null,
  ready: boolean,
) {
  const costs=b && b.excludedCents<=b.expenseCents ? b.expenseCents+b.extraCostsCents-b.excludedCents : null;
  const profit=ready && b?.revenueCents!=null && costs!==null ? b.revenueCents-costs : null;
  const margin=profit!==null && b?.revenueCents ? 100*profit/b.revenueCents : null;
  return {costs,profit,margin};
}

export function balances(book:Book) {
  const {source,basis:b}=book;
  const change=source ? source.inCents-source.outCents : null;
  const final=!source?.incomeReview && !book.failed && change!==null && b?.openingCents!=null ? b.openingCents+change : null;
  const {costs,profit,margin}=managementResult(b,!!source && !source.incomeReview && !book.failed);
  const partial=!!b && (b.periods!==b.expected || b.undatedCents>0 || source?.excludedAccount===true);
  // A provisional statement should never disclose a final balance as its
  // last running total. Show only cumulative movements during review.
  let balance=final===null ? 0 : (b?.openingCents??0);
  const methodGap=source ? (source.incomeReview?.flowCents??source.inCents) -
    Object.keys(methodLabels).reduce((sum,key)=>sum+(source.methods[key]??0),0) : null;
  const days=(source?.days??[]).map(row=>{
    balance+=row.inCents-row.outCents;
    return {...row, balance};
  });
  return {change,final,costs,profit,margin,partial,days,methodGap};
}

export const methodLabels: Record<string,string> = {
  cash:"Dinheiro",bank_slip:"Boleto",credit_card:"Cartão de crédito",debit_card:"Cartão de débito",
  transfer:"Transferência",check:"Cheque",health_insurance:"Convênio",
};
