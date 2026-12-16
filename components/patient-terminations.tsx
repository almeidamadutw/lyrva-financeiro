"use client";

import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, ChevronRight, CircleAlert, FileSignature, FileX2, LoaderCircle, Plus, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { TerminationEditor } from "@/components/termination-editor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { comparePersonNames } from "@/lib/person-name-order";
import { formatPayAmount as money, payToday } from "@/lib/professional-pay";
import { directions, matchesTermination, progress, terminationListSchema, type Termination, type TerminationList } from "@/lib/patient-terminations";

const filterStyle = "h-10 min-w-0 rounded-xl border bg-white px-3 text-sm focus-visible:ring-2 focus-visible:ring-[#00bf63]";
const displayDate = (date: string) => date.split("-").reverse().join("/");

export function PatientTerminations({ unit }: { unit: string }) {
  const [data, setData] = useState<TerminationList | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [direction, setDirection] = useState("");
  const [status, setStatus] = useState("");
  const [editor, setEditor] = useState<Termination | "new" | null>(null);
  const today = payToday();
  const code = unit === "salto" ? "salto_de_pirapora" : unit === "todas" ? undefined : unit;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await getSupabaseBrowserClient()
          .rpc("get_patient_terminations", { p_unit_code: code }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error?.code === "42501") {
          setError("Seu perfil não tem acesso aos distratos desta unidade. Troque a unidade no topo do painel.");
          return;
        }
        if (result.error) throw result.error;
        setData(terminationListSchema.parse(result.data));
      } catch {
        if (!controller.signal.aborted) setError("Não foi possível carregar os distratos. Tente novamente.");
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, code]);

  function reload() {
    setEditor(null);
    setData(null);
    setError("");
    setAttempt(n => n + 1);
  }

  function resetFilters() {
    setDirection("");
    setStatus("");
    setSearch("");
  }

  function openEditor(item: Termination | "new") {
    toast.dismiss("distrato-salvo");
    setEditor(item);
  }

  function saved(row: Termination) {
    setData(previous => previous && { ...previous, rows: [row, ...previous.rows.filter(item => item.id !== row.id)] });
    if (editor === "new") resetFilters();
    setEditor(null);
    toast.success(editor === "new" ? "Distrato cadastrado." : "Distrato atualizado.", { id: "distrato-salvo" });
  }

  if (error) return <div className="surface-card space-y-3 rounded-3xl p-6">
    <p role="alert" className="text-sm">{error}</p>
    <Button variant="outline" onClick={reload}><RefreshCw /> Tentar novamente</Button>
  </div>;
  if (!data) return <div className="surface-card flex items-center gap-2 rounded-3xl p-6 text-sm" role="status">
    <LoaderCircle className="size-4 animate-spin" /> Carregando distratos…
  </div>;

  const rows = data.rows.filter(row => matchesTermination(row, today, search, direction, status))
    .sort((a, b) => comparePersonNames(a.patient_name, b.patient_name) || b.cancelled_on.localeCompare(a.cancelled_on));
  const balance = (key: string) => rows.reduce((sum, row) => sum + (row.direction === key ? progress(row, today).balance : 0), 0);
  const metrics = [
    { icon: ArrowDownLeft, title: "A receber", value: money(balance("receive")), tone: "bg-[#e4f8ee] text-[#007c44]" },
    { icon: ArrowUpRight, title: "A estornar", value: money(balance("refund")), tone: "bg-[#fff1db] text-[#915917]" },
    { icon: FileSignature, title: "Sem assinatura", value: rows.filter(row => !row.signed).length, tone: "bg-[#e6eff9] text-[#395e8a]" },
    { icon: CheckCircle2, title: "Concluídos", value: rows.filter(row => progress(row, today).complete).length, tone: "bg-[#e5f1ea] text-[#275740]" },
  ];
  return <div className="space-y-5">
    <section className="surface-card rounded-3xl p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">Distratos de pacientes</h2>
          <p className="mt-1 text-sm text-[#617269]">Controle manual por unidade. As baixas ficam registradas apenas nesta aba.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" className="rounded-xl" aria-label="Atualizar distratos" onClick={reload}><RefreshCw /></Button>
          <Button onClick={() => openEditor("new")} className="rounded-xl"><Plus /> Novo distrato</Button>
        </div>
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-[minmax(170px,1fr)_auto_auto]">
        <div className="relative min-w-0">
          <Search className="absolute left-3 top-3 size-4 text-[#72847a]" />
          <Input type="search" aria-label="Buscar paciente" placeholder="Buscar paciente" value={search}
            onChange={event => setSearch(event.target.value)} className="h-10 rounded-xl pl-9" />
        </div>
        <select className={filterStyle} aria-label="Tipo de acerto" value={direction} onChange={event => setDirection(event.target.value)}>
          <option value="">Todos os acertos</option>
          {Object.entries(directions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select className={filterStyle} aria-label="Situação" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">Todas as situações</option>
          <option value="open">Em andamento</option>
          <option value="unsigned">Sem assinatura</option>
          <option value="pending">Com saldo em aberto</option>
          <option value="partial">Parcialmente pagos</option>
          <option value="overdue">Com parcela vencida</option>
          <option value="paid">Pagos ou estornados</option>
          <option value="complete">Concluídos</option>
        </select>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(({ icon: Icon, title, value, tone }) => <div key={title} className="flex min-w-0 items-center gap-3 rounded-2xl bg-[#f6f8f5] px-4 py-3">
          <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tone}`}><Icon className="size-5" /></span>
          <div><p className="text-xs font-medium text-[#5b6f63]">{title}</p><p className="mt-0.5 text-xl font-semibold tabular-nums">{value}</p></div>
        </div>)}
      </div>
    </section>

    <section className="surface-card overflow-hidden rounded-3xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4">
        <h3 className="font-display text-xl font-semibold">Acompanhamento <span className="ml-1 text-base text-[#547061]">({rows.length})</span></h3>
        {(status || search || direction) && <Button variant="ghost" size="sm" onClick={resetFilters}>Limpar filtros</Button>}
      </div>
      {rows.length === 0 ? <div className="grid justify-items-center gap-2 px-6 py-12 text-center">
        <FileX2 className="mb-1 size-8 text-[#63786c]" />
        <p className="font-semibold">{data.rows.length ? "Nenhum distrato com esses filtros." : "Nenhum distrato cadastrado."}</p>
        <p className="text-sm text-[#65756b]">{data.rows.length ? "Limpe os filtros ou busque outro paciente." : "Use Novo distrato para começar a acompanhar um cancelamento."}</p>
      </div> : <ul className="divide-y">
        {rows.map(row => {
          const { balance, paidCount, next, overdue, complete } = progress(row, today);
          const payment = row.direction === "none" ? "Sem valor a acertar" : !balance
            ? row.direction === "refund" ? "Estornado" : "Pago"
            : paidCount ? "Parcial" : row.direction === "refund" ? "A estornar" : "A receber";
          return <li key={row.id}>
            <button type="button" aria-label={`Abrir distrato de ${row.patient_name}`} onClick={() => openEditor(row)}
              className="grid w-full items-center gap-4 px-5 py-5 text-left transition hover:bg-[#f5faf6] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#00bf63] sm:grid-cols-2 xl:grid-cols-[1.6fr_1.1fr_1.15fr_1fr_auto]">
              <span className="min-w-0">
                <span className="block break-words font-semibold">{row.patient_name}</span>
                <span className="mt-1 block text-xs text-[#607368]">{data.units.find(u => u.id === row.unit_id)?.name} · {displayDate(row.cancelled_on)}</span>
                <span className="mt-1 block truncate text-sm text-[#526458]">{row.reason}</span>
              </span>
              <span className="min-w-0 text-sm">
                <span className="block text-xs text-[#617269]">{directions[row.direction]}</span>
                {row.method && <><strong className="mt-1 block">{money(row.total_cents)}</strong><span className="block break-words text-xs">{row.method} · {row.parts.length === 1 ? "À vista" : row.parts.length + "x"}</span></>}
              </span>
              <span className="min-w-0 text-sm">
                {row.parts.length > 0 && <><span className="block font-medium">{payment} · {paidCount}/{row.parts.length}</span>
                  <span className="mt-1.5 block h-1.5 w-full max-w-36 overflow-hidden rounded-full bg-[#e3eae4]"><span className="block h-full rounded-full bg-[#139561]" style={{width: (paidCount / row.parts.length * 100) + "%"}} /></span>
                  {balance > 0 && <span className="mt-1.5 block text-xs">Saldo de {money(balance)}</span>}
                  {next && <span className={`mt-1 flex items-center gap-1 text-xs ${overdue ? "text-[#9b4037]" : "text-[#56685e]"}`}>{overdue && <CircleAlert className="size-3" />}{overdue ? "Venceu em" : "Vence em"} {displayDate(next)}</span>}</>}
              </span>
              <span className="space-y-1.5">
                <span className={`block w-fit rounded-full px-2.5 py-1 text-xs font-medium ${row.signed ? "bg-[#e4f8ee] text-[#116138]" : "bg-[#fff1db] text-[#845216]"}`}>{row.signed ? "Assinado" : "Falta assinatura"}</span>
                {complete && <span className="block text-xs font-semibold text-[#17633b]">Concluído</span>}
              </span>
              <span className="flex items-center gap-1 text-sm font-medium text-[#146640]">Abrir <ChevronRight className="size-4" /></span>
            </button>
          </li>;
        })}
      </ul>}
    </section>
    {editor && <TerminationEditor initial={editor === "new" ? null : editor} units={data.units}
      onClose={() => setEditor(null)} onSaved={saved} onReload={reload} />}
  </div>;
}
