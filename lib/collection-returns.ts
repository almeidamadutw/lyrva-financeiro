import { z } from "zod";
import type { FinanceReport } from "./finance-report-pdf";

const day = z.string().date();
export const returnsSchema = z.array(z.object({
  patient: z.string().min(1),
  unit: z.string().min(1),
  eventDay: day,
  paidDay: day,
  amount: z.number().finite().positive(),
  status: z.enum(["confirmed", "note", "unlinked"]),
}).refine(row => row.paidDay >= row.eventDay));

export type PaymentReturn = z.infer<typeof returnsSchema>[number];
export type ReturnsFilter = { from: string; to: string; search: string };

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
export const returnDate = (date: string) => date.split("-").reverse().join("/");
export const returnAmount = (amount: number) => amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function reviewReason(row: PaymentReturn) {
  if (row.status === "note") return "Acordo citado em observação";
  if (row.status === "unlinked") return "Vínculo do pagamento a verificar";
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
  if (rows.some(row => (row.status === "confirmed") === review)) throw new Error("Confira a lista selecionada.");
  const { from, to, search } = filters;
  const period = [unit, from && "De " + returnDate(from), to && "Até " + returnDate(to),
    !from && !to && "Todo o histórico", search.trim() && "Busca por " + search.trim()].filter(Boolean).join(" · ");
  const criteria = review
    ? "Pacientes fora da régua com pagamento confirmado. Falta validar o acordo ou seu vínculo com o pagamento. Esses casos ficam fora das retomadas confirmadas."
    : "Pacientes fora da régua com renegociação concluída e pagamento confirmado pelo Clinicorp no mesmo título, contrato ou tratamento.";
  return {
    title: review ? "Renegociações para conferir" : "Pacientes que voltaram a pagar após renegociação",
    subtitle: [period, criteria, "Período pelo primeiro pagamento desde o registro. Uma linha por paciente e unidade. O valor corresponde ao primeiro dia de pagamento.",
      !rows.length && "Nenhum registro para esta seleção."].filter(Boolean).join("\n"),
    columns: ["Paciente", "Unidade", review ? "Registro" : "Acordo", "1º pagamento", "Pago no dia", ...(review ? ["Motivo da conferência"] : [])],
    rows: rows.map(row => [row.patient, row.unit, returnDate(row.eventDay), returnDate(row.paidDay),
      returnAmount(row.amount), ...(review ? [reviewReason(row)] : [])]),
    filename: ["LYVRA", review ? "renegociacoes-para-conferir" : "retomadas-confirmadas", from, to].filter(Boolean).join("-") + ".pdf",
  };
}
