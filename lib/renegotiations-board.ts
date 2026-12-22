import type { Renegotiation } from "./renegotiations";
import type { FinanceReport } from "./finance-report-pdf";

export const views = {
  all: "Todos",
  negotiating: "Em negociação",
  waiting: "Aguardando",
  paid: "1º boleto pago",
  unpaid: "1º boleto não pago",
  later: "Outras parcelas em atraso",
  pending: "Vínculos a conferir",
  review: "Histórico a conferir",
  reviewPaid: "Indícios com baixa",
  reviewLate: "Indícios com atraso",
};
export type BoardView = keyof typeof views;
export type BoardFilters = {
  search: string;
  responsible: string;
  from: string;
  to: string;
  basis: "record" | "first";
};
export const boardDefaults: BoardFilters = {
  search: "", responsible: "", from: "2026-01-01", to: "", basis: "record",
};
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const normalized = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const cents = (v: number) => Math.round(v * 100);
export const countLabel = (n: number, label: string) => n + " " + label + (n === 1 ? "" : "s");
export const money = (v: number | null) => v === null ? "—" : brl.format(v);
export const date = (s?: string | null) => s ? s.split("-").reverse().join("/") : "—";
export const owner = (row: Renegotiation) => row.responsible?.trim() || "Sem autoria identificada";
export const firstDay = (row: Renegotiation) => row.status === "paid" ? row.parts.find(part => part.number === 1)?.paidDay : null;
export const laterOverdue = (row: Renegotiation) => row.parts.some(part => part.number > 1 && part.overdue);
const closed = (row: Renegotiation) => row.status === "waiting" || row.status === "paid" || row.status === "unpaid";

export function filterBoard(rows: Renegotiation[], filters: BoardFilters) {
  const { from, to, responsible, basis } = filters;
  const search = normalized(filters.search);
  return rows.filter(row => {
    const on = basis === "first" ? firstDay(row) : row.day;
    return on && (!from || on >= from) && (!to || on <= to)
      && (!responsible || owner(row) === responsible)
      && (!search || normalized(row.patient).includes(search));
  });
}

export function matchesView(row: Renegotiation, view: BoardView) {
  // Pistas históricas nunca se misturam com acordos registrados, nem na exportação.
  if (row.status === "review") return view === "review" ||
    (view === "reviewPaid" && Boolean(row.suggestedPaidDay)) ||
    (view === "reviewLate" && Boolean(row.suggestedLate));
  if (view === "later") return closed(row) && laterOverdue(row);
  if (view === "pending") return row.review;
  return view === "all" || row.status === view;
}

export function boardSummary(rows: Renegotiation[]) {
  const recorded = rows.filter(r => r.status !== "review");
  const agreements = recorded.filter(closed);
  const patients = (group: Renegotiation[]) => new Set(group.map(row => JSON.stringify([row.unitCode, row.patientKey]))).size;
  const paid = agreements.filter(row => row.status === "paid");
  const offeredKnown = agreements.every(row => row.offered !== null);
  const total = (field: "original" | "received" | "offered") =>
    agreements.reduce((sum, row) => sum + cents(row[field] ?? 0), 0);
  const original = total("original");
  const received = total("received");
  const offered = offeredKnown ? total("offered") : null;
  // Never offset an overpayment on one agreement against another patient's balance.
  const balance = offeredKnown
    ? agreements.reduce((sum, row) => sum + Math.max(0, cents(row.offered!) - cents(row.received)), 0) / 100
    : null;
  return {
    negotiating: patients(recorded.filter(row => row.status === "negotiating")),
    patients: patients(agreements),
    closed: agreements.length,
    paid: paid.length,
    paidPatients: patients(paid),
    firstRate: agreements.length ? paid.length / agreements.length : null,
    receivedRate: original > 0 ? received / original : null,
    original: original / 100,
    received: received / 100,
    offered: offered === null ? null : offered / 100,
    balance,
    late: agreements.reduce((sum, row) => sum + row.late, 0),
    pending: agreements.filter(row => row.review).length,
  };
}

export function monthlyPayments(rows: Renegotiation[]) {
  const months = new Map<string, { first: number; later: number }>();
  for (const row of rows) {
    if (!closed(row)) continue;
    for (const part of row.parts) {
      if (!part.paidDay || part.received <= 0) continue;
      const key = part.paidDay.slice(0, 7);
      const month = months.get(key) ?? { first: 0, later: 0 };
      if (part.number === 1) month.first += cents(part.received);
      else month.later += cents(part.received);
      months.set(key, month);
    }
  }
  return [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, amounts]) => ({
    month, first: amounts.first / 100, later: amounts.later / 100, total: (amounts.first + amounts.later) / 100,
  }));
}

function reportRows(rows: Renegotiation[], view: BoardView) {
  if (rows.some(row => !matchesView(row, view))) throw new Error("A seleção mudou. Atualize a lista.");
  return rows;
}

export function boardReport(rows: Renegotiation[], view: BoardView, scope: string): FinanceReport {
  const selection = reportRows(rows, view);
  const summary = boardSummary(selection);
  const review = view.startsWith("review");
  return {
    title: "Renegociações · " + views[view],
    filename: review ? "LYVRA-historico-a-conferir.pdf" : "LYVRA-renegociacoes.pdf",
    subtitle: scope + "\n" + (review
      ? "Possíveis acordos. Confirme a origem e o vínculo dos boletos antes de incluir estes registros nos indicadores."
      : [
        countLabel(summary.closed, "acordo") + " de " + countLabel(summary.patients, "paciente") + " por unidade · " + summary.paid + " com 1º boleto pago · " + countLabel(summary.late, "parcela") + " em atraso",
        "Dívida original " + money(summary.original) + " · Acordado " + money(summary.offered) + " · Recebido acumulado " + money(summary.received) + " · Saldo " + money(summary.balance),
        "Totais apenas de acordos fechados. Os valores recebidos incluem todas as parcelas com baixa." + (summary.pending ? " Há vínculos a conferir." : ""),
      ].join("\n")),
    columns: review ? ["Paciente", "Unidade", "Registro", "Responsável", "Indício"]
      : ["Paciente e unidade", "Responsável", "Registro e prazo", "Dívida e proposta", "1º boleto e baixa", "Recebido e alertas"],
    rows: selection.map(r => review
      ? [r.patient, r.unit, date(r.day), owner(r), [r.reason ?? "Conferir no Clinicorp", r.suggestedPaidDay && "Boleto com baixa em " + date(r.suggestedPaidDay),
        r.suggestedLate ? countLabel(r.suggestedLate, "boleto") + " em atraso" : ""].filter(Boolean).join(" · ")]
      : [r.patient + "\n" + r.unit, owner(r),
        date(r.day) + (r.promised ? "\nPrazo " + date(r.promised) : ""),
        countLabel(r.count, "parcela") + "\n" + money(r.original) + (r.offered === null ? "" : "\nProposta " + money(r.offered)),
        views[r.status] + (firstDay(r) ? "\n" + date(firstDay(r)) : ""),
        [closed(r) ? money(r.received) : "—", r.late ? countLabel(r.late, "parcela") + " em atraso" : "", r.review ? "Conferir vínculo" : ""].filter(Boolean).join("\n")]),
  };
}

export type BoardSheet = {
  name: string;
  rows: (string | number | null)[][];
  currency: number[];
};

export function boardSheets(rows: Renegotiation[], view: BoardView, scope: string): BoardSheet[] {
  const selection = reportRows(rows, view);
  if (view.startsWith("review")) {
    const review = boardReport(selection, view, scope);
    return [{ name: "Histórico a conferir", rows: [review.columns, ...review.rows], currency: [] }];
  }
  const totals = boardSummary(selection);
  return [{
    name: "Resumo", currency: [2],
    rows: [
      ["Indicador", "Quantidade ou filtro", "Valor"],
      ["Seleção", scope, null],
      ["Situação", views[view], null],
      ["Pacientes em negociação por unidade", totals.negotiating, null],
      ["Pacientes com acordo por unidade", totals.patients, null],
      ["Acordos fechados e dívida original", totals.closed, totals.original],
      ["Valor dos acordos fechados", null, totals.offered],
      ["Acordos com primeiro boleto pago", totals.paid, null],
      ["Recebido em todas as parcelas", null, totals.received],
      ["Saldo dos acordos fechados", null, totals.balance],
      ["Parcelas vencidas do acordo", totals.late, null],
      ["Acordos com vínculo a conferir", totals.pending, null],
    ],
  }, {
    name: "Acompanhamento", currency: [5, 6, 10, 11],
    rows: [
      ["Paciente", "Unidade", "Responsável", "Registro", "Parcelas vencidas na origem", "Dívida original", "Proposta",
        "Data combinada", "1º boleto", "Data do 1º pagamento", "Recebido", "Saldo do acordo", "Atrasos atuais", "Conferir vínculo", "Referência"],
      ...selection.map(r => [r.patient, r.unit, owner(r), date(r.day), r.count, r.original, r.offered, date(r.promised),
        views[r.status], date(firstDay(r)), closed(r) ? r.received : null,
        closed(r) && r.offered !== null ? Math.max(0, cents(r.offered) - cents(r.received)) / 100 : null,
        r.late, r.review ? "Sim" : "Não", r.id]),
    ],
  }, {
    name: "Parcelas", currency: [5, 7],
    rows: [
      ["Paciente", "Unidade", "Referência", "Parcela", "Vencimento", "Valor", "Data da baixa", "Recebido", "Origem da baixa", "Em atraso", "Conferir vínculo"],
      ...selection.flatMap(r => r.parts.map(p => [r.patient, r.unit, r.id, p.number, date(p.due), p.amount, date(p.paidDay),
        p.received, !p.paidDay ? "—" : p.manual ? "Manual" : "Clinicorp", p.overdue ? "Sim" : "Não", p.review ? "Sim" : "Não"])),
    ],
  }, {
    name: "Recebimentos mensais", currency: [1, 2, 3],
    rows: [
      ["Mês da baixa", "Primeiro boleto", "Demais parcelas", "Total recebido"],
      ...monthlyPayments(selection).map(m => [m.month, m.first, m.later, m.total]),
    ],
  }];
}
