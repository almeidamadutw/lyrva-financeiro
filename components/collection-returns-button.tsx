"use client";

import { useEffect, useMemo, useState } from "react";
import { FileText, LoaderCircle, RefreshCw } from "lucide-react";
import { FinanceReportButton } from "@/components/finance-report-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { analyticsUnitCode } from "@/lib/collection-analytics";
import {
  agreementReturns, filterReturns, mergeReturns, returnAmount, returnDate,
  returnsReport, returnsSchema, returnsStart, reviewReason,
} from "@/lib/collection-returns";
import { comparePersonNames } from "@/lib/person-name-order";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export function CollectionReturnsButton({ unit }: { unit: string }) {
  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" className="rounded-xl bg-[#183b32] text-white hover:bg-[#235441]">
        <FileText /> Relatório de retomadas
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] gap-4 overflow-y-auto rounded-3xl p-5 sm:max-w-4xl sm:p-6">
      <ReturnsContent key={unit} unit={unit} />
    </DialogContent>
  </Dialog>;
}

function ReturnsContent({ unit }: { unit: string }) {
  const [data, setData] = useState<ReturnType<typeof agreementReturns> | null>(null);
  const [legacy, setLegacy] = useState<ReturnType<typeof returnsSchema.parse> | null | "failed">(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [review, setReview] = useState(false);
  const [from, setFrom] = useState(returnsStart);
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const unitLabel = unit === "todas" ? "Todas as unidades autorizadas" : unit === "salto" ? "Salto de Pirapora" : "Sorocaba";

  useEffect(() => {
    const controller = new AbortController();
    const args = { p_unit_code: analyticsUnitCode(unit) ?? undefined };
    async function loadCurrent() {
      try {
        const result = await getSupabaseBrowserClient().rpc("get_renegotiations", args).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error) throw result.error;
        setData(agreementReturns(result.data));
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    async function loadLegacy() {
      try {
        const result = await getSupabaseBrowserClient().rpc("get_collection_payment_returns", args).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error) throw result.error;
        setLegacy(returnsSchema.parse(result.data));
      } catch {
        if (!controller.signal.aborted) setLegacy("failed");
      }
    }
    void loadCurrent();
    void loadLegacy();
    return () => controller.abort();
  }, [unit, attempt]);

  function retry() {
    setFailed(false);
    setReview(false);
    setLegacy(null);
    setData(null);
    setAttempt(n => n + 1);
  }
  const all = useMemo(() => data ? mergeReturns(data, Array.isArray(legacy) ? legacy : [])
    .sort((a, b) => comparePersonNames(a.patient, b.patient) || b.paidDay.localeCompare(a.paidDay)) : [], [data, legacy]);
  const filters = { from, to, search };
  const invalid = Boolean(from && to && from > to);
  const lists = filterReturns(all, filters);
  const rows = review ? lists.review : lists.confirmed;
  const headers = ["Paciente", "Unidade", review ? "Registro" : "Acordo", review ? "Pagamento" : "Baixa do 1º", review ? "Pago no dia" : "Recebido"];
  return <>
    <DialogHeader className="pr-5 text-left">
      <p className="eyebrow">{unitLabel}</p>
      <DialogTitle className="font-display text-xl leading-tight text-[#192820] sm:text-2xl">Pacientes que voltaram a pagar</DialogTitle>
      <DialogDescription className="leading-5">Acordos desde 01/01/2026 com baixa do primeiro boleto. O paciente continua no relatório mesmo que tenha outra dívida na régua ou atrase uma parcela seguinte.</DialogDescription>
    </DialogHeader>
    {failed ? <div className="space-y-3 text-sm" role="alert">
      <p>Não foi possível consultar as retomadas. Confira seu acesso à unidade e tente de novo.</p>
      <Button variant="outline" onClick={retry}><RefreshCw /> Tentar de novo</Button>
    </div> : !data ? <p role="status" className="flex items-center gap-2 py-8 text-sm">
      <LoaderCircle className="size-4 animate-spin" /> Conferindo pagamentos…
    </p> : <>
      <div className="grid min-w-0 grid-cols-1 items-end gap-3 min-[380px]:grid-cols-2 sm:grid-cols-[1fr_1fr_1.5fr_auto]">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="returns-from" className="text-xs">{review ? "Pagamento · de" : "1º pagamento · de"}</Label>
          <Input id="returns-from" type="date" value={from} min={returnsStart} max={to || undefined} onChange={event => setFrom(event.target.value)} className="min-w-0 rounded-xl px-2 text-xs sm:text-sm" />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="returns-to" className="text-xs">Até</Label>
          <Input id="returns-to" type="date" value={to} min={from || returnsStart} onChange={event => setTo(event.target.value)} className="min-w-0 rounded-xl px-2 text-xs sm:text-sm" />
        </div>
        <Input type="search" aria-label="Buscar paciente no relatório" placeholder="Buscar paciente" value={search} onChange={event => setSearch(event.target.value)} className="col-span-full rounded-xl sm:col-span-1" />
        <Button className="col-span-full rounded-xl sm:col-span-1" variant="ghost" size="sm" onClick={() => { setFrom(returnsStart); setTo(""); setSearch(""); }}>Limpar filtros</Button>
      </div>
      {invalid ? <p role="alert" className="text-sm text-[#9b4d3e]">A data inicial deve ser anterior ou igual à data final.</p> : <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Situação da retomada" className="flex flex-wrap gap-1 rounded-xl bg-[#f1f4f0] p-1">
            {[false, true].map(item => <Button key={String(item)} size="sm" variant="ghost" aria-pressed={review === item} disabled={item && !Array.isArray(legacy)}
              onClick={() => setReview(item)} className="rounded-lg px-2 text-xs aria-pressed:bg-white aria-pressed:text-[#137044] aria-pressed:shadow-sm sm:text-sm">
              {item ? "Histórico a conferir" : "Confirmadas"} · {item ? Array.isArray(legacy) ? lists.review.length : "—" : lists.confirmed.length}
            </Button>)}
          </div>
          <FinanceReportButton report={() => returnsReport(rows, unitLabel, filters, review)} />
        </div>
        {legacy === null && <p role="status" className="text-sm">Consultando o histórico anterior da régua…</p>}
        {legacy === "failed" && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-[#825925]">
          A consulta do histórico anterior falhou. As retomadas confirmadas estão disponíveis.
          <Button size="sm" variant="outline" onClick={retry}><RefreshCw /> Tentar de novo</Button>
        </div>}
        {review && <p className="rounded-xl bg-[#fff6e4] p-3 text-sm leading-5 text-[#825925]">A consulta antiga identificou pagamentos sem comprovar qual era o primeiro boleto do acordo. Esses registros ficam fora das retomadas confirmadas.</p>}
        {!rows.length ? <div role="status" className="rounded-2xl border border-dashed p-6 text-center text-sm text-[#58675e]">
          {review ? "Nenhum caso para conferir nesta seleção." : "Nenhuma retomada confirmada nesta seleção."}
          {!review && lists.review.length > 0 && <div className="mt-2"><Button size="sm" variant="link" onClick={() => setReview(true)}>Ver casos para conferir</Button></div>}
        </div> : <div className="min-w-0 overflow-y-auto rounded-2xl border border-[#e0e8e1] sm:max-h-[40dvh]">
          <div className="sticky top-0 hidden grid-cols-[2fr_1.3fr_1fr_1fr_1fr] gap-3 bg-[#edf5ef] px-4 py-3 text-xs font-semibold text-[#385345] md:grid">
            {headers.map(header => <span className="last:text-right" key={header}>{header}</span>)}
          </div>
          <ul className="divide-y divide-[#e7ebe7]">
            {rows.map((row, index) => <li key={index} className="grid gap-2 px-4 py-3 text-sm text-[#33433a] md:grid-cols-[2fr_1.3fr_1fr_1fr_1fr] md:items-center md:gap-3">
              <div className="min-w-0 break-words font-semibold">{row.patient}
                {row.status === "confirmed"
                  ? <p className="mt-1 text-xs font-normal text-[#17643e]">Baixa · {row.source}</p>
                  : <p className="mt-1 text-xs font-normal text-[#95652b]">{reviewReason(row)}</p>}
              </div>
              {[row.unit, returnDate(row.eventDay), returnDate(row.paidDay), returnAmount(row.amount)].map((value, column) =>
                <span key={column} className="flex justify-between gap-2 text-xs tabular-nums last:font-semibold md:block md:last:text-right">
                  <span className="font-normal text-[#637468] md:sr-only">{headers[column + 1]}</span>{value}
                </span>)}
            </li>)}
          </ul>
        </div>}
        <p className="text-xs leading-5 text-[#627269]">{review ? "O valor soma os pagamentos do primeiro dia identificado na consulta antiga." : "Uma linha por acordo. O valor corresponde ao recebimento do primeiro boleto."} O PDF inclui só a lista selecionada.</p>
      </>}
    </>}
  </>;
}
