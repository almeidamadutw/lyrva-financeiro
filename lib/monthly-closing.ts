import { z } from "zod";
import type { FinanceReport } from "./finance-report-pdf";

const count = z.number().int().nonnegative();
const stamp = z.string().refine(value => Number.isFinite(Date.parse(value)));
const statement = z.object({
  receipts: z.object({
    count, receivedCents: count, uncertainCount: count, confirmedOnlyCents: count, confirmedOnlyCount: count,
    coveredDays: count, lastSyncAt: stamp.nullable(),
  }),
  collections: z.object({ count, overdueCents: count, unverified: count, agreements: count, agreedCents: count }),
  invoices: z.object({ total: count, issued: count, sent: count, pending: count, unissued: count }).nullable(),
  checkouts: z.object({ open: count, review: count, gapCents: count, checkedAt: stamp.nullable(), syncError: z.boolean() }).nullable(),
  terminations: z.object({ count, unsigned: count, receiveCents: count, refundCents: count }).nullable(),
  attendance: z.object({ pending: count, awaitingApproval: count, approved: count, paid: count, dueCents: count, paidCents: count }).nullable(),
});

export const closingResult = z.object({
  month: z.string(), unit: z.string(), canClose: z.boolean(), revision: count, readAt: stamp,
  live: statement, blocked: z.array(z.enum(["access","month","coverage","receipts","checkouts"])),
  history: z.array(z.object({
    revision: count, action: z.enum(["close","reopen"]), at: stamp, actor: z.string(),
    note: z.string().nullable(), report: statement.nullable(),
  })),
});
export type Closing = z.infer<typeof closingResult>;
export type Statement = z.infer<typeof statement>;
export type ClosingEvent = Closing["history"][number];

const zone = "America/Sao_Paulo";
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const currency = (cents: number) => money.format(cents / 100);
export const dateTime = (value: string | null) => value
  ? new Date(value).toLocaleString("pt-BR", { timeZone: zone, dateStyle: "short", timeStyle: "short" })
  : "Sem conferência";
export const periodName = (iso: string) => new Date(iso.slice(0,7) + "-01T12:00:00Z")
  .toLocaleDateString("pt-BR", { timeZone: zone, month: "long", year: "numeric" });

export function availablePeriods(now = new Date()) {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(now).split("-").map(Number);
  return Array.from({ length: (year - 2026) * 12 + month }, (_, i) =>
    new Date(Date.UTC(year, month - i - 1, 1)).toISOString().slice(0,10));
}

export function notices(data: Closing) {
  const { checkouts } = data.live;
  const messages = {
    month: "Mês em andamento. A confirmação fica disponível no mês seguinte, pelo horário de São Paulo.",
    access: "Algumas áreas têm acesso restrito. Consulte a gestão para o fechamento completo.",
    receipts: "Há recebimentos com divergência ou sem confirmação. Confira a origem antes de fechar.",
    coverage: "Faltam dias na sincronização do Clinicorp. O total recebido é parcial.",
    checkouts: checkouts?.syncError ? "A última sincronização de checkouts falhou ou está pausada. Aguarde a atualização."
      : "O Clinicorp ainda não concluiu a conferência dos checkouts deste mês.",
  };
  return data.blocked.map(code => messages[code]);
}

type Block = { title: string; caption: string; rows: [string, string][] | null };
export function sections(s: Statement): Block[] {
  const { collections: c, invoices: i, checkouts: x, terminations: t, attendance: a } = s;
  return [
    { title: "Cobrança", caption: "Vencidos no mês e ainda em aberto na consulta.", rows: [
      ["Saldo vencido verificado",currency(c.overdueCents)], ["Boletos verificados",String(c.count)], ["Boletos a conferir fora do saldo",String(c.unverified)],
    ] },
    { title: "Renegociações", caption: "Acordos fechados no mês, mesmo sem baixa.", rows: [
      ["Valor acordado",currency(c.agreedCents)], ["Acordos fechados",String(c.agreements)],
    ] },
    { title: "Notas fiscais", caption: "Boletos pagos por data de confirmação fiscal.", rows: i && [
      ["Boletos na fila",String(i.total)], ["Com nota emitida",String(i.issued)], ["Com nota enviada",String(i.sent)],
      ["A conferir",String(i.pending)], ["Sem emissão identificada",String(i.unissued)],
    ] },
    { title: "Checkouts", caption: "Orçamentos aprovados no mês. A diferença pode incluir parcelas futuras.", rows: x && [
      ["Diferença em aberto e revisão",x.checkedAt ? currency(x.gapCents) : "Sem conferência"],
      ["Em aberto",x.checkedAt ? String(x.open) : "—"], ["A conferir",x.checkedAt ? String(x.review) : "—"],
      ["Última conferência",dateTime(x.checkedAt)],
    ] },
    { title: "Distratos", caption: "Cancelamentos do mês e parcelas ainda em aberto.", rows: t && [
      ["A receber",currency(t.receiveCents)], ["A devolver",currency(t.refundCents)], ["Distratos",String(t.count)], ["Sem assinatura",String(t.unsigned)],
    ] },
    { title: "Diárias", caption: "Por dia trabalhado. O valor a pagar inclui diárias à espera de aprovação.", rows: a && [
      ["A pagar",currency(a.dueCents)], ["Total já pago",currency(a.paidCents)], ["A validar",String(a.pending)],
      ["Aguardando aprovação",String(a.awaitingApproval)], ["Aprovadas a pagar",String(a.approved)], ["Pagas",String(a.paid)],
    ] },
  ];
}

export function closingPdf(data: Closing, unit: string, saved: ClosingEvent | undefined, beta: boolean): FinanceReport {
  const s = saved?.report ?? data.live;
  const r = s.receipts;
  const label = saved ? "Fechamento v" + Math.ceil(saved.revision / 2) + (saved.revision !== data.revision ? " · Histórico" : "") : "Prévia";
  return {
    summary: true,
    title: (beta ? "BETA · Dados fictícios · " : "") + label + " · " + unit,
    subtitle: [
      periodName(data.month) + " · " + dateTime(saved?.at ?? data.readAt) + " (São Paulo)" + (saved ? " · " + saved.actor : ""),
      "Recebimentos brutos por data de recebimento ou, na ausência, de confirmação. Os controles abaixo não se somam ao caixa.",
      "A cobrança inclui os vencidos do mês ainda em aberto na data da consulta. Checkouts podem incluir parcelas futuras.",
      ...(saved ? [] : notices(data)),
    ].join("\n"),
    filename: (beta ? "beta-" : "") + "lyvra-" + data.unit + "-" + data.month.slice(0,7) + (saved ? "-v" + Math.ceil(saved.revision / 2) : "-previa") + ".pdf",
    columns: ["Área", "Indicador", "Resultado"],
    rows: [
      ["Recebimentos","Recebidos e confirmados",r.coveredDays ? currency(r.receivedCents) : "Sem cobertura"],
      ["Recebimentos","Pagamentos incluídos",String(r.count)],
      ["Recebimentos","Recebimentos a conferir, fora do total",String(r.uncertainCount)],
      ["Recebimentos","Confirmados sem recebimento",currency(r.confirmedOnlyCents) + " (" + r.confirmedOnlyCount + ")"],
      ["Clinicorp","Dias de lançamento consultados",String(r.coveredDays)],
      ["Clinicorp","Sincronização mais recente",dateTime(r.lastSyncAt)],
      ...sections(s).flatMap(block => block.rows?.map(([key, value]) => [block.title,key,value]) ?? [[block.title,"Acesso restrito","—"]]),
    ],
  };
}
