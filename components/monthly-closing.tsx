"use client";

import { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, ClipboardCheck, Clock3, FileText, FileX2,
  Handshake, History, ListChecks, LoaderCircle, LockKeyhole, RefreshCw, RotateCcw, WalletCards } from "lucide-react";
import { FinanceBook } from "@/components/finance-book";
import { FinanceReportButton } from "@/components/finance-report-button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { availablePeriods, closingPdf, closingResult, currency, dateTime, notices, periodName, sections } from "@/lib/monthly-closing";
import type { Closing, ClosingEvent, Statement } from "@/lib/monthly-closing";

type Unit = { code: string; name: string; value: string };
type Scope = { unit: Unit; month: string; beta: boolean; openDre?: (month:string)=>void };
type Props = { units: Unit[]; selectedUnit: string; selectUnit: (value: string) => void; beta: boolean; reviewMonth?:string; openDre?:Scope["openDre"] };

const icons = [WalletCards, Handshake, FileText, ListChecks, FileX2, ClipboardCheck];
const version = (event: ClosingEvent) => Math.ceil(event.revision / 2);

export function MonthlyClosing({ units, selectedUnit, selectUnit, beta, reviewMonth, openDre }: Props) {
  const [tab,setTab] = useState(reviewMonth?"profit":"overview");
  const periods = availablePeriods();
  const [month, setMonth] = useState(reviewMonth && periods.includes(reviewMonth) ? reviewMonth : periods[0]);
  const index = periods.indexOf(month);
  const unit = units.find(item => item.value === selectedUnit) ?? units[0];
  if (!unit || !month) return <p>Nenhuma competência disponível para este acesso.</p>;

  return <div className="grid min-w-0 gap-4 text-[#18382d]">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="Unidade do fechamento" className="flex max-w-full flex-wrap gap-1 rounded-2xl border border-[#dfe5df] bg-white p-1">
        {units.map(item => <button key={item.code} type="button" aria-pressed={unit.code === item.code}
          className="rounded-xl px-3 py-2 text-[14px] font-semibold hover:bg-[#f2f6f2] aria-pressed:bg-[#143c31] aria-pressed:text-white"
          onClick={() => selectUnit(item.value)}>{item.name}</button>)}
      </div>
      <div className="flex items-center gap-1 rounded-2xl border border-[#dfe5df] bg-white p-1">
        <Button variant="ghost" size="icon" aria-label="Mês anterior" disabled={index >= periods.length-1} onClick={() => setMonth(periods[index+1])}><ArrowLeft /></Button>
        <CalendarDays aria-hidden className="size-4" />
        <select className="min-h-9 bg-white px-1 text-[14px] font-semibold" aria-label="Competência" value={month} onChange={e => setMonth(e.target.value)}>
          {periods.map(date => <option value={date} key={date}>{periodName(date).replace(/^./, letter => letter.toUpperCase())}</option>)}
        </select>
        <Button variant="ghost" size="icon" aria-label="Mês seguinte" disabled={index <= 0} onClick={() => setMonth(periods[index-1])}><ArrowRight /></Button>
      </div>
    </div>
    <Period key={unit.code + month} unit={unit} month={month} beta={beta} tab={tab} setTab={setTab} openDre={openDre} />
  </div>;
}

async function request({ unit, month }: Scope, current?: Closing, note?: string, signal?: AbortSignal) {
  const mutation = current && current.history[0]?.action === "close" ? "reopen" : "close";
  const query = getSupabaseBrowserClient().rpc("monthly_closing", {
    p_unit_code: unit.code, p_month: month,
    ...(current ? { p_action: mutation, p_revision: current.revision, p_note: note,
      p_preview: mutation === "close" ? current.live : null } : {}),
  });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error?.code === "42501") throw new Error("Seu acesso não permite esta operação na unidade.");
  if (error?.code === "40001") throw new Error("Os valores ou a versão mudaram. Atualize e confira novamente.");
  if (error?.code === "22023") throw new Error("Confira o período, a justificativa e as pendências de sincronização.");
  const parsed = closingResult.safeParse(data);
  if (error || !parsed.success || parsed.data.month !== month || parsed.data.unit !== unit.code)
    throw new Error(current ? "Não foi possível confirmar a gravação. Atualize o histórico antes de tentar de novo."
      : "Não foi possível consultar o mês. Tente atualizar em instantes.");
  return parsed.data;
}

function Period(scope: Scope & {tab:string;setTab:(tab:string)=>void}) {
  const { unit, month, beta } = scope;
  const [data, setData] = useState<Closing>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [writing, setWriting] = useState(false);
  const [revision, setRevision] = useState<number>();
  useEffect(() => {
    const abort = new AbortController();
    void request({unit,month,beta},undefined,undefined,abort.signal).then(result => {
      if (!abort.signal.aborted) setData(result);
    }).catch(err => {
      if (!abort.signal.aborted) setError(err instanceof Error ? err.message : "Falha na consulta.");
    });
    return () => abort.abort();
  }, [unit, month, beta, attempt]);

  function refresh() {
    setData(undefined);
    setRevision(undefined);
    setError("");
    setAttempt(n => n + 1);
  }
  async function save(note: string) {
    if (!data || writing) return;
    setWriting(true);
    try {
      setData(await request(scope, data, note));
      setRevision(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Confira o histórico antes de tentar novamente.");
    } finally {
      setWriting(false);
    }
  }

  if (error) return <div role="alert" className="surface-card flex flex-wrap items-center gap-3 rounded-2xl p-5 text-[14px]">
    <AlertCircle className="size-5 text-amber-800" />{error}<Button variant="outline" onClick={refresh}>Atualizar</Button>
  </div>;
  if (!data) return <div role="status" className="surface-card flex min-h-56 items-center justify-center gap-3 rounded-2xl p-5">
    <LoaderCircle className="size-5 animate-spin" /> Conferindo {unit.name} · {periodName(month)}…
  </div>;

  const latest = data.history[0];
  const closed = latest?.action === "close";
  const saved = revision === undefined ? (closed ? latest : undefined) : data.history.find(e => e.revision === revision && e.report);
  const showLive = !saved;
  const historical = saved && saved.revision !== data.revision;
  const report = saved?.report ?? data.live;
  const status = saved ? (historical ? "Histórico" : "Fechado") + " · v" + version(saved)
    : closed ? "Posição atual" : latest ? "Reaberto" : "Prévia";
  const warnings = showLive ? notices(data) : [];
  const changed = saved && differentFigures(report, data.live);

  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e2efe7] px-3 py-1 text-[14px] font-semibold">
          {saved ? <CheckCircle2 className="size-4" /> : <Clock3 className="size-4" />}{status}
        </span>
        <span className="text-[14px] text-[#586b62]">{saved ? saved.actor + " · " + dateTime(saved.at) : "Consulta de " + dateTime(data.readAt)}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="rounded-xl" disabled={writing} onClick={refresh}><RefreshCw />Atualizar</Button>
        {scope.openDre && data.canClose && <Button variant="outline" className="rounded-xl" disabled={writing} onClick={()=>scope.openDre?.(month)}>Ver DRE atual</Button>}
        <FinanceReportButton report={() => closingPdf(data,unit.name,saved,beta)} />
        {data.canClose && !historical && (!closed || saved) && <Decision key={data.revision} scope={scope} data={data} closed={closed} busy={writing} onSave={save} />}
      </div>
    </div>
    {data.history.length > 0 && <div className="surface-card flex flex-wrap items-center gap-3 rounded-2xl p-3 text-[14px]">
      <History className="size-4" />
      <select aria-label="Versão do relatório" className="min-h-8 max-w-full bg-white font-medium" value={saved?.revision ?? 0}
        onChange={e => setRevision(Number(e.target.value))}>
        <option value={0}>Posição atual</option>
        {data.history.filter(e => e.report).map(e => <option key={e.revision} value={e.revision}>Versão {version(e)} · {dateTime(e.at)}</option>)}
      </select>
      {changed && <span className="text-amber-900">Há diferenças entre esta versão e a posição atual.</span>}
      {closed && showLive && <span>O fechamento salvo continua na versão {version(latest)}.</span>}
    </div>}
    {warnings.length > 0 && <div role="status" className="grid gap-1.5 rounded-2xl border border-[#e8dfc2] bg-[#fffbef] p-4 text-[14px] text-[#6b511d]">
      {warnings.map(message => <p key={message} className="flex items-start gap-2"><AlertCircle className="mt-0.5 size-4 shrink-0" />{message}</p>)}
    </div>}
    <FinanceBook unit={unit} month={month} beta={beta} refresh={refresh} tab={scope.tab} onTab={scope.setTab}
      book={report.finance} editable={showLive && !closed && data.canClose}>
      <ReportBody scope={scope} report={report} />
    </FinanceBook>
    {!data.canClose && <p className="text-[14px] text-[#576a60]">A gestão da unidade pode confirmar ou reabrir o fechamento.</p>}
    {data.history.length > 0 && <section className="surface-card rounded-2xl p-5">
      <h2 className="mb-2 font-semibold">Histórico da competência</h2>
      {data.history.map(e => <div key={e.revision} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[#e5ebe6] py-3 text-[14px]">
        <div className="min-w-0"><strong>{e.action === "close" ? "Fechamento" : "Reabertura"} · v{version(e)}</strong>
          <span className="text-[#576a60]"> · {e.actor} · {dateTime(e.at)}</span>
          {e.note && <p className="mt-1 break-words">{e.note}</p>}
        </div>
        {e.report && <FinanceReportButton report={() => closingPdf(data,unit.name,e,beta)} />}
      </div>)}
    </section>}
  </>;
}

function differentFigures(a: Statement, b: Statement) {
  const key = (s: Statement) => JSON.stringify(s, (k,v) => ["lastSyncAt","checkedAt"].includes(k) ? undefined : v);
  return key(a) !== key(b);
}

function ReportBody({ scope, report }: { scope: Scope; report: Statement }) {
  const r = report.receipts;
  return <>
    <section className="overflow-hidden rounded-[22px] bg-[#113c32] text-white">
      <div className="grid gap-6 p-5 md:p-6 @3xl:grid-cols-[1.25fr_1fr_1fr]">
        <div>
          <h2 className="text-[14px] text-[#c4e7d9]">{scope.unit.name} · {periodName(scope.month)}</h2>
          <p className="my-2 font-display text-3xl font-semibold tracking-tight tabular-nums">{r.coveredDays ? currency(r.receivedCents) : "Sem cobertura"}</p>
          <p className="text-[14px]">Recebimentos brutos confirmados · {r.count}</p>
        </div>
        <div className="self-center">
          <p className="text-[14px] text-[#c4e7d9]">Confirmados sem recebimento</p>
          <p className="my-2 text-xl font-semibold tabular-nums">{r.coveredDays ? currency(r.confirmedOnlyCents) : "—"}</p>
          <p className="text-[14px]">{r.confirmedOnlyCount} fora do total recebido</p>
        </div>
        <div className="self-center">
          <p className="text-[14px] text-[#c4e7d9]">Recebimentos a conferir</p>
          <p className="my-2 text-xl font-semibold">{r.uncertainCount}</p>
          <p className="text-[14px]">{!r.coveredDays ? "Aguardando sincronização" : r.uncertainCount ? "Excluídos até a conferência" : "Sem divergência identificada"}</p>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t border-white/15 bg-black/10 px-5 py-3 text-[14px] text-[#daf1e8] md:px-6">
        <span>Clinicorp · {r.coveredDays} dias de lançamento consultados</span>
        <span>Sincronização mais recente · {dateTime(r.lastSyncAt)}</span>
      </div>
    </section>
    <p className="text-[14px] leading-relaxed text-[#53665c]">O valor bruto usa o recebimento ou, na ausência dele, a confirmação. O fluxo de caixa segue o livro do Clinicorp e pode incluir juros e multas. Confira o extrato do Clinicorp antes de fechar. Os controles abaixo são independentes e ficam fora dessa soma.</p>
    <div className="grid gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
      {sections(report).map((block, index) => {
        const Icon = icons[index];
        return <section key={block.title} className="surface-card flex min-w-0 flex-col rounded-[20px] p-5">
          <h3 className="mb-3 flex items-center gap-2.5 font-display text-lg font-semibold">
            <span className="grid size-9 place-items-center rounded-xl bg-[#edf5ef]"><Icon className="size-4.5" /></span>{block.title}
          </h3>
          {block.rows ? <>
            <dl className="mb-3 grid gap-2 text-[14px]">
              {block.rows.map(([name, value],i) => <div key={name} className={"flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 " +
                (i === 0 ? "mb-1 border-b border-[#e3eae4] pb-3" : "")}>
                <dt className="text-[#53665c]">{name}</dt>
                <dd className={"tabular-nums " + (i === 0 ? "text-base font-semibold" : "font-medium")}>{value}</dd>
              </div>)}
            </dl>
            <p className="mt-auto text-[13px] leading-relaxed text-[#63746c]">{block.caption}</p>
          </> : <p className="flex items-center gap-2 text-[14px] text-[#53665c]"><LockKeyhole className="size-4" />Acesso restrito</p>}
        </section>;
      })}
    </div>
  </>;
}

function Decision({ scope, data, closed, busy, onSave }: {
  scope: Scope; data: Closing; closed: boolean; busy: boolean; onSave: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [verified, setVerified] = useState(false);
  const title = closed ? "Reabrir mês" : "Fechar mês";
  return <AlertDialog onOpenChange={() => { setNote(""); setVerified(false); }}>
    <AlertDialogTrigger asChild>
      <Button className="rounded-xl bg-[#17583f] text-white hover:bg-[#0f412f]" disabled={busy || (!closed && data.blocked.length > 0)}>
        {closed ? <RotateCcw /> : <LockKeyhole />}{title}
      </Button>
    </AlertDialogTrigger>
    <AlertDialogContent className="max-h-[90svh] overflow-auto rounded-2xl">
      <AlertDialogHeader>
        <AlertDialogTitle>{scope.beta ? "Simular · " : ""}{title}</AlertDialogTitle>
        <AlertDialogDescription>{scope.unit.name} · {periodName(scope.month)}<br />
          {closed ? "A versão anterior ficará disponível no histórico. Informe por que a competência precisa de revisão."
            : "Esta ação salva a conferência dos valores exibidos. Os lançamentos continuam disponíveis e nenhum pagamento será realizado."}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {!closed && data.live.finance && <p className="text-[14px]">
        Saídas de caixa do Clinicorp · {data.live.finance.source ? currency(data.live.finance.source.outCents) : "Pendente"}.{" "}
        {data.live.finance.basis?.revenueCents==null ? "A receita por competência está pendente. Esta versão ficará sem lucro apurado." : "Revise também a apuração gerencial."}
      </p>}
      {!closed && <label className="flex items-start gap-2 text-[14px] font-medium">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[#16543f]" checked={verified} onChange={e => setVerified(e.target.checked)} />
        Conferi os {currency(data.live.receipts.receivedCents)} recebidos e revisei as pendências desta unidade.
      </label>}
      <label className="grid gap-2 text-[14px] font-medium">{closed ? "Motivo da reabertura" : "Observação da gestão (opcional)"}
        <textarea rows={3} maxLength={400} className="w-full rounded-xl border p-3 font-normal" value={note}
          onChange={e => setNote(e.target.value)} placeholder="Evite nomes ou dados de pacientes." />
      </label>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
        <Button disabled={busy || (closed ? !note.trim() : !verified)} onClick={() => void onSave(note)}>
          {busy && <LoaderCircle className="animate-spin" />}{closed ? "Confirmar reabertura" : "Confirmar fechamento"}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
