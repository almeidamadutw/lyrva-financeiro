"use client";

import { useMemo, useState } from "react";
import { ChevronRight, CircleAlert, FileSpreadsheet, LoaderCircle, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { FinanceReportButton } from "@/components/finance-report-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Renegotiation } from "@/lib/renegotiations";
import {
  boardDefaults, boardReport, boardSheets, boardSummary, countLabel, date, filterBoard, firstDay, matchesView,
  money, monthlyPayments, owner, views, type BoardFilters, type BoardSheet, type BoardView,
} from "@/lib/renegotiations-board";
import { comparePersonNames } from "@/lib/person-name-order";

const control = "h-10 w-full min-w-0 rounded-xl border bg-white px-2.5 text-sm focus-visible:ring-2 focus-visible:ring-[#00bf63]";
const label = "grid min-w-0 gap-1.5 text-xs font-medium text-[#52685a]";
const pageSize = 25;

function ExcelButton({ getSheets, disabled }: { getSheets: () => BoardSheet[]; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      const sheets = getSheets();
      const { utils, writeFile } = await import("xlsx");
      const book = utils.book_new();
      for (const { name, rows, currency } of sheets) {
        const sheet = utils.aoa_to_sheet(rows);
        sheet["!cols"] = rows[0].map((_, col) => ({
          wch: Math.min(55, Math.max(15, ...rows.slice(0, 150).map(row => String(row[col] ?? "").length + 3))),
        }));
        if (rows.length > 1) sheet["!autofilter"] = { ref: sheet["!ref"]! };
        for (let row = 1; row < rows.length; row++) {
          for (const col of currency) {
            const cell = sheet[utils.encode_cell({ r: row, c: col })];
            if (cell?.t === "n") cell.z = '"R$" #,##0.00';
          }
        }
        utils.book_append_sheet(book, sheet, name);
      }
      writeFile(book, "LYVRA-renegociacoes.xlsx", { compression: true });
    } catch {
      toast.error("Não foi possível gerar a planilha. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }
  return <Button type="button" variant="outline" className="rounded-xl" onClick={download} disabled={busy || disabled}>
    {busy ? <LoaderCircle className="animate-spin" /> : <FileSpreadsheet />}{busy ? "Gerando…" : "Baixar Excel"}
  </Button>;
}

const percent = (v: number | null) => v === null ? "—" : v.toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const tones = {
  negotiating: "bg-[#e6eff9] text-[#335982]",
  waiting: "bg-[#fff1db] text-[#845216]",
  paid: "bg-[#e4f8ee] text-[#116138]",
  unpaid: "bg-[#fbe8e4] text-[#983a2c]",
  review: "bg-[#f0ebff] text-[#55418b]",
};

function Summary({ rows, firstOnly }: { rows: Renegotiation[]; firstOnly: boolean }) {
  const summary = useMemo(() => boardSummary(rows), [rows]);
  const months = useMemo(() => monthlyPayments(rows), [rows]);
  const peak = Math.max(1, ...months.map(m => m.total));
  const items = [
    ["Dívida original", money(summary.original), "Parcelas vencidas incluídas"],
    ["Valor acordado", money(summary.offered), "Propostas aceitas"],
    ["Recebido", money(summary.received), summary.receivedRate === null ? "Todas as baixas" : percent(summary.receivedRate) + " da dívida original"],
    ["Saldo dos acordos", money(summary.balance), countLabel(summary.late, "parcela") + " em atraso"],
  ];
  return <section className="surface-card space-y-4 rounded-3xl p-5 md:p-6" aria-label="Resultados das renegociações">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-display text-xl font-semibold">Resultado dos acordos</h2>
      <p className="text-sm text-[#4c6557]">{!firstOnly && <><strong>{summary.negotiating}</strong> em negociação <span aria-hidden>·</span> <strong>{summary.patients}</strong> com acordo <span aria-hidden>·</span> </>}<strong>{summary.paidPatients}</strong> {summary.paidPatients === 1 ? "voltou" : "voltaram"} a pagar</p>
    </div>
    <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {items.map(([title, value, hint], index) => <div key={title} className={index === 2
        ? "min-w-0 rounded-2xl bg-[#183b32] px-4 py-3 text-white"
        : "min-w-0 rounded-2xl bg-[#f5f8f5] px-4 py-3 text-[#213e31]"}>
        <dt className="text-sm font-medium">{title}</dt>
        <dd className="my-1 text-xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere]">{value}</dd>
        <dd className={index === 2 ? "text-xs text-[#b2f5cd]" : "text-xs text-[#52685a]"}>{hint}</dd>
      </div>)}
    </dl>
    <div className="space-y-1.5">
      {!firstOnly && <><div className="flex flex-wrap justify-between gap-1 text-sm">
        <span><strong>{summary.paid}</strong> de <strong>{countLabel(summary.closed, "acordo")}</strong> com 1º boleto pago</span>
        <strong className="text-[#146640]">{percent(summary.firstRate)}</strong>
      </div>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-[#e6ede8]">
        <div className="h-full rounded-full bg-[#139561]" style={{ width: ((summary.firstRate ?? 0) * 100) + "%" }} />
      </div></>}
      <p className="pt-1 text-xs leading-5 text-[#53675b]">
        Pacientes contados uma vez por unidade em cada grupo. Os valores somam acordos fechados e todas as baixas até hoje.
        {summary.pending > 0 && <strong className="text-[#875215]"> Há {countLabel(summary.pending, "acordo")} com vínculos a conferir.</strong>}
        {summary.offered === null && " O valor acordado e o saldo dependem de propostas ainda sem valor registrado."}
      </p>
    </div>
    {!!months.length && <details className="border-t pt-3 text-sm">
      <summary className="cursor-pointer font-medium text-[#18553b]">Recebimentos por mês da baixa</summary>
      <p className="mb-3 mt-2 text-xs text-[#53675b]">Todas as baixas dos acordos selecionados, inclusive as posteriores ao período.</p>
      <div className="max-h-72 overflow-auto">
        <table className="w-full min-w-[470px] text-right text-xs tabular-nums">
          <thead><tr className="text-[#4c6557]"><th className="text-left">Mês</th><th>1º boleto</th><th>Demais</th><th>Total</th><th className="w-1/4"><span className="sr-only">Total em relação ao maior mês</span></th></tr></thead>
          <tbody>{months.map(m => <tr key={m.month} className="border-b last:border-0">
            <th scope="row" className="py-2 text-left">{m.month.split("-").reverse().join("/")}</th>
            <td>{money(m.first)}</td><td>{money(m.later)}</td><td className="font-semibold">{money(m.total)}</td>
            <td className="pl-3"><div aria-hidden className="h-2 rounded-full bg-[#edf2ef]"><div className="h-full rounded-full bg-[#168757]" style={{ width: (100 * m.total / peak) + "%" }} /></div></td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
  </section>;
}

function ListItem({ row, open }: { row: Renegotiation; open: () => void }) {
  const review = row.status === "review";
  const first = firstDay(row);
  const late = row.parts.filter(part => part.overdue).sort((a, b) => a.number - b.number)[0];
  const paid = row.parts.filter(part => part.paidDay).length;
  return <li>
    <button type="button" onClick={open} aria-label={"Abrir " + row.patient + " · " + row.unit + " · " + date(row.day) + " · " + views[row.status] + (row.late ? " · " + countLabel(row.late, "parcela") + " em atraso" : "")}
      className="grid w-full grid-cols-1 items-center gap-3 px-5 py-4 text-left text-sm transition hover:bg-[#f5faf6] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#00bf63] sm:grid-cols-2 xl:grid-cols-[1.5fr_1fr_1fr_1.1fr_auto]">
      <span className="grid min-w-0 gap-1">
        <strong className="break-words text-base">{row.patient}</strong>
        <span className="text-xs text-[#52685a]">{row.unit} · {date(row.day)}</span>
        <span className="break-words text-xs text-[#52685a]">{owner(row)}</span>
      </span>
      {review ? <span className="break-words text-[#52685a] xl:col-span-2">{row.reason || "Confira o acordo e os boletos no Clinicorp."}</span> : <>
        <span className="grid gap-1 tabular-nums">
          <span className="text-xs text-[#52685a]">{countLabel(row.count, "parcela")} de origem</span>
          <strong>{money(row.original)}</strong>
          <span className="text-xs text-[#52685a]">Proposta {money(row.offered)}</span>
        </span>
        <span className="grid gap-1 tabular-nums">
          <span className="text-xs text-[#52685a]">Recebido</span>
          <strong>{row.status === "negotiating" ? "—" : money(row.received)}</strong>
          {row.parts.length > 0 && <span className="text-xs text-[#52685a]">{paid} de {row.parts.length} pagas</span>}
        </span>
      </>}
      <span className="grid min-w-0 gap-1.5 text-xs">
        <span className={"w-fit rounded-full px-2.5 py-1 font-semibold " + tones[row.status]}>{views[row.status]}</span>
        {review && row.suggestedPaidDay && <strong className="text-[#146640]">Boleto com baixa em {date(row.suggestedPaidDay)}</strong>}
        {review && Boolean(row.suggestedLate) && <span className="font-medium text-[#983a2c]">{countLabel(row.suggestedLate ?? 0, "boleto")} em atraso</span>}
        {row.promised && <span className="text-[#52685a]">Combinado para {date(row.promised)}</span>}
        {first && <span className="text-[#146640]">Baixa em {date(first)}</span>}
        {row.late > 0 && <span className="font-semibold text-[#983a2c]">
          {late ? late.number + "ª parcela em atraso" : "Acordo em atraso"}{row.late > 1 && " · " + row.late + " vencidas"}
        </span>}
        {!review && row.review && <span className="font-medium text-[#845216]">Conferir vínculo</span>}
      </span>
      <span className="flex items-center gap-1 font-medium text-[#146640]">{row.canEdit && review ? "Conferir" : "Abrir"} <ChevronRight className="size-4" /></span>
    </button>
  </li>;
}

type Props = {
  rows: Renegotiation[];
  unit: string;
  today: string;
  onOpen: (row: Renegotiation) => void;
  onRefresh: () => void;
  busy: boolean;
};

export function RenegotiationsBoard({ rows, unit, today, onOpen, onRefresh, busy }: Props) {
  const [filters, setFilters] = useState(boardDefaults);
  const [view, setView] = useState<BoardView>(() => rows.length && rows.every(r => r.status === "review") ? "review" : "all");
  const [page, setPage] = useState(0);
  const owners = useMemo(() => Array.from(new Set(rows.map(owner))).sort(comparePersonNames), [rows]);
  const invalid = filters.from && filters.to && filters.from > filters.to
    ? "A data inicial precisa ser anterior ou igual à data final."
    : [filters.from, filters.to].some(value => value && (value < boardDefaults.from || value > today))
      ? "Escolha datas entre 01/01/2026 e " + date(today) + "." : "";
  const filtered = useMemo(() => filterBoard(rows, filters).sort((a, b) => Number(b.late > 0) - Number(a.late > 0)
    || b.day.localeCompare(a.day) || comparePersonNames(a.patient, b.patient)), [rows, filters]);
  const selection = useMemo(() => filtered.filter(row => matchesView(row, view)), [filtered, view]);
  const counts = useMemo(() => (Object.keys(views) as BoardView[])
    .filter(key => filters.basis === "record" || ["paid", "later", "pending"].includes(key))
    .map(key => ({ key, count: filtered.filter(row => matchesView(row, key)).length })), [filtered, filters.basis]);
  const pages = Math.ceil(selection.length / pageSize);
  const current = Math.max(0, Math.min(page, pages - 1));
  const scope = [
    unit === "todas" ? "Todas as unidades autorizadas" : unit === "salto" ? "Salto de Pirapora" : "Sorocaba",
    filters.basis === "first" ? "1º pagamento" : "Acordo ou contato",
    filters.from && "de " + date(filters.from), "até " + date(filters.to || today),
    filters.responsible, filters.search.trim() && "Busca por " + filters.search.trim(),
  ].filter(Boolean).join(" · ");
  const patch = (fields: Partial<BoardFilters>) => {
    setFilters(previous => ({ ...previous, ...fields }));
    setPage(0);
    if (fields.basis === "first") setView("paid");
    if (fields.basis === "record") setView("all");
  };
  function reset() {
    setFilters(boardDefaults);
    setView("all");
    setPage(0);
  }
  return <div className="min-w-0 space-y-4" aria-busy={busy}>
    <section className="surface-card space-y-4 rounded-3xl p-5 md:p-6" aria-label="Filtros de renegociações">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-semibold">Acordos e retomadas</h2>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={reset}>Limpar filtros</Button>
          <Button type="button" variant="outline" className="rounded-xl" onClick={onRefresh} disabled={busy}>
            <RefreshCw className={busy ? "animate-spin" : ""} />Atualizar
          </Button>
        </div>
      </div>
      <div className="grid min-w-0 items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1.4fr_1.2fr_1.1fr_1fr_1fr]">
        <label className={label}>Paciente
          <span className="relative min-w-0">
            <Search className="absolute left-3 top-3 size-4 text-[#72847a]" />
            <Input type="search" className="h-10 rounded-xl pl-9" placeholder="Buscar por nome" value={filters.search} onChange={e => patch({ search: e.target.value })} />
          </span>
        </label>
        <label className={label}>Responsável
          <select className={control} value={filters.responsible} onChange={e => patch({ responsible: e.target.value })}>
            <option value="">Todas as pessoas</option>
            {owners.map(name => <option value={name} key={name}>{name}</option>)}
          </select>
        </label>
        <label className={label}>Filtrar pela data
          <select className={control} value={filters.basis} onChange={e => patch({ basis: e.target.value === "first" ? "first" : "record" })}>
            <option value="record">Acordo ou contato</option><option value="first">1º pagamento</option>
          </select>
        </label>
        <label className={label}>De
          <Input type="date" min="2026-01-01" max={filters.to || today} className={control} value={filters.from} onChange={e => patch({ from: e.target.value })} />
        </label>
        <label className={label}>Até
          <Input type="date" min={filters.from || "2026-01-01"} max={today} className={control} value={filters.to} onChange={e => patch({ to: e.target.value })} />
        </label>
      </div>
      {invalid && <p role="alert" className="text-sm text-[#9b4037]">{invalid}</p>}
    </section>
    {!invalid && <>
      {filtered.some(r => r.status !== "review") && <Summary rows={filtered} firstOnly={filters.basis === "first"} />}
      <section className="surface-card min-w-0 overflow-hidden rounded-3xl" aria-label="Lista de renegociações">
        <div className="space-y-3 border-b p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">Acompanhamento</h2>
            <div className="flex flex-wrap gap-2">
              <FinanceReportButton report={() => boardReport(selection, view, scope)} disabled={!selection.length || busy} />
              <ExcelButton getSheets={() => boardSheets(selection, view, scope)} disabled={!selection.length || busy} />
            </div>
          </div>
          <div role="group" aria-label="Filtrar a lista e os arquivos" className="flex flex-wrap gap-1.5">
            {counts.map(({ key, count }) => <Button type="button" key={key} variant="ghost" size="sm" aria-pressed={view === key}
              onClick={() => { setView(key); setPage(0); }}
              className={"rounded-xl text-xs aria-pressed:bg-[#183b32] aria-pressed:text-white " + (key.startsWith("review") ? tones.review
                : count > 0 && (key === "unpaid" || key === "later") ? tones.unpaid : "bg-[#f1f4f0]")}>
              {views[key]} · {count}
            </Button>)}
          </div>
          <p className="text-xs leading-5 text-[#52685a]" role="status">
            {countLabel(selection.length, "registro")} na seleção. Os arquivos incluem todas as páginas desta lista.
          </p>
          {view.startsWith("review") ? <p className="rounded-xl bg-[#f0ebff] p-3 text-sm text-[#55418b]">
            A baixa ou o atraso pertencem ao boleto sugerido. Confira se houve acordo antes de incluir o caso nos resultados.
          </p> : selection.some(r => r.late > 0) && <p className="flex items-start gap-2 rounded-xl bg-[#fff1ec] p-3 text-sm text-[#8a3926]">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />Há parcelas em atraso. Confira as baixas antes de cobrar. Boletos de um acordo não podem ser renegociados de novo.
          </p>}
        </div>
        {selection.length ? <ul className="divide-y">
          {selection.slice(current * pageSize, (current + 1) * pageSize).map(row =>
            <ListItem key={row.id} row={row} open={() => onOpen(row)} />)}
        </ul> : <div className="space-y-2 px-5 py-10 text-center text-sm">
          <p className="font-medium">Nenhum registro nesta seleção.</p>
          <p className="text-[#53675b]">{filters.basis === "first" ? "A data do primeiro pagamento mostra apenas acordos com a primeira baixa confirmada."
            : "Confira o período e a unidade. Os possíveis acordos ficam em Histórico a conferir."}</p>
        </div>}
        {pages > 1 && <nav aria-label="Páginas da lista" className="flex flex-wrap items-center justify-center gap-3 border-t p-4 text-sm">
          <Button type="button" variant="outline" size="sm" disabled={!current} onClick={() => setPage(current - 1)}>Anterior</Button>
          <span aria-live="polite">{current + 1} de {pages}</span>
          <Button type="button" variant="outline" size="sm" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Próxima</Button>
        </nav>}
      </section>
    </>}
  </div>;
}
