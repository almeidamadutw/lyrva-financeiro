import { z } from "zod";
import type { FinanceReport } from "./finance-report-pdf";

export const returnsStart = "2026-01-01";
const day = z.string().date();
const identity = { patient: z.string().trim().min(1), unit: z.string().trim().min(1) };

// The previous RPC groups all receipts on a single day. Even its "confirmed"
// rows lack the exact first bill and remain separate from tracked agreements.
export const returnsSchema = z.array(z.object({
  ...identity,
  eventDay: day,
  paidDay: day,
  amount: z.number().finite().positive(),
  status: z.enum(["confirmed", "note", "unlinked"]),
}).refine(row => row.paidDay >= row.eventDay));

const agreementsSchema = z.object({
  today: day,
  rows: z.array(z.object({
    ...identity, id: z.string().min(1), day,
    status: z.enum(["negotiating", "waiting", "paid", "unpaid", "review"]),
    parts: z.array(z.object({
      number: z.number().int().positive(), id: z.string().min(1).nullable(),
      received: z.number().finite().nonnegative(), manual: z.boolean(), paidDay: day.nullable(),
    })),
  })),
});

type Legacy = z.infer<typeof returnsSchema>[number];
export type PaymentReturn = Omit<Legacy, "status"> & (
  { status: "confirmed"; source: "Clinicorp" | "Manual no LYVRA" } |
  { status: "legacy" | "note" | "unlinked" }
);
export type ReturnsFilter = { from: string; to: string; search: string };

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
const matchKey = (patient: string, unit: string, date: string) => JSON.stringify([normalize(patient), normalize(unit), date]);
export const returnDate = (date: string) => date.split("-").reverse().join("/");
export const returnAmount = (amount: number) => amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function agreementReturns(payload: unknown) {
  const { rows, today } = agreementsSchema.parse(payload);
  const confirmed: PaymentReturn[] = [];
  const trackedDays = new Set<string>();
  const paidDays = new Set<string>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.day < returnsStart || row.day > today || row.status === "review" || row.status === "negotiating") continue;
    const { patient, unit } = row;
    trackedDays.add(matchKey(patient, unit, row.day));
    for (const p of row.parts) {
      if (p.paidDay) paidDays.add(matchKey(patient, unit, p.paidDay));
    }
    if (row.status !== "paid" || seen.has(row.id)) continue;
    const first = row.parts.find(p => p.number === 1);
    if (!first?.paidDay || first.paidDay < row.day || first.paidDay > today || first.received <= 0 ||
        (!first.manual && !first.id) || row.parts.filter(p => p.number === 1).length !== 1) {
      throw new Error("Confira a baixa do primeiro boleto.");
    }
    seen.add(row.id);
    confirmed.push({ patient, unit, eventDay: row.day, paidDay: first.paidDay, amount: first.received,
      status: "confirmed", source: first.manual ? "Manual no LYVRA" : "Clinicorp" });
  }
  return { confirmed, trackedDays, paidDays, today };
}

export function mergeReturns(data: ReturnType<typeof agreementReturns>, legacy: Legacy[]) {
  const rows = [...data.confirmed];
  for (const { patient, unit, eventDay, paidDay, amount, status } of legacy) {
    if (eventDay < returnsStart || paidDay > data.today ||
        data.trackedDays.has(matchKey(patient, unit, eventDay)) || data.paidDays.has(matchKey(patient, unit, paidDay))) continue;
    rows.push({ patient, unit, eventDay, paidDay, amount, status: status === "confirmed" ? "legacy" : status });
  }
  return rows;
}

export function reviewReason(row: PaymentReturn) {
  if (row.status === "note") return "Acordo citado em observação";
  if (row.status === "unlinked") return "Vínculo do pagamento a verificar";
  if (row.status === "legacy") return "Histórico sem identificação do 1º boleto";
  return "";
}

export function filterReturns(data: PaymentReturn[], { from, to, search }: ReturnsFilter) {
  const query = normalize(search);
  const rows = data.filter(row => (!from || row.paidDay >= from) && (!to || row.paidDay <= to)
    && (!query || normalize(row.patient).includes(query)));
  return {
    confirmed: rows.filter(row => row.status === "confirmed"),
    review: rows.filter(row => row.status !== "confirmed"),
  };
}

export function returnsReport(
  rows: PaymentReturn[], unit: string, filters: ReturnsFilter, review: boolean,
): FinanceReport {
  if (rows.some(row => (row.status === "confirmed") === review || (row.status === "confirmed" && !row.source))) {
    throw new Error("Confira a lista selecionada.");
  }
  const { from, to, search } = filters;
  const period = [unit, from && "De " + returnDate(from), to && "Até " + returnDate(to),
    search.trim() && "Busca por " + search.trim()].filter(Boolean).join(" · ");
  const criteria = review
    ? "Histórico anterior da régua desde 01/01/2026. Os valores somam os pagamentos do primeiro dia identificado. Confira o vínculo com o acordo antes de reconhecer a retomada."
    : "Acordos desde 01/01/2026. Uma linha por acordo com o primeiro boleto pago, mesmo com outras parcelas em atraso. O valor se refere apenas à baixa do primeiro boleto.";
  return {
    title: review ? "Renegociações para conferir" : "Pacientes que voltaram a pagar após renegociação",
    subtitle: [period, criteria, "Filtro de datas pelo pagamento.", !rows.length && "Nenhum registro para esta seleção."].filter(Boolean).join("\n"),
    columns: ["Paciente", "Unidade", review ? "Registro" : "Acordo", review ? "Pagamento" : "Baixa do 1º boleto",
      review ? "Pago no dia" : "Recebido", review ? "Motivo da conferência" : "Origem da baixa"],
    rows: rows.map(row => [row.patient, row.unit, returnDate(row.eventDay), returnDate(row.paidDay),
      returnAmount(row.amount), row.status === "confirmed" ? row.source : reviewReason(row)]),
    filename: ["LYVRA", review ? "renegociacoes-para-conferir" : "retomadas-confirmadas", from, to].filter(Boolean).join("-") + ".pdf",
  };
}
