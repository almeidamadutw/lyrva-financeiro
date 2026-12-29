"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { AlertCircle, CheckCircle2, Clock3, Eye, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { periodName } from "@/lib/monthly-closing";
import { atSP, findText, kinds, matchesDate, money, ranges, spDay, total, when, type Range } from "@/lib/payables";
import { sorocabaPosition, type SorocabaPosition, type SorocabaReport } from "@/lib/sorocaba-position";

const card = "surface-card min-w-0 rounded-[20px] p-4 @xl:p-5";
const row = "flex flex-wrap items-center justify-between gap-3";
const small = "text-[13px] leading-relaxed text-[#52695e]";
const field = "min-h-10 w-full min-w-0 rounded-xl border border-[#cad9d0] bg-white px-3 text-sm text-[#16392e]";
const mode = "rounded-xl px-3 py-2 text-sm font-medium hover:bg-[#f1f6f2] aria-pressed:bg-[#123d32] aria-pressed:text-white";
const count = (n: number) => n === 1 ? "1 conta" : n + " contas";
type Filters = { query: string; vendor: string; range: Range };
const allItems: Filters = { query: "", vendor: "", range: "all" };

export function SorocabaSource({ children, initialSimulation = false }: { children: ReactNode; initialSimulation?: boolean }) {
  const [simulation, simulate] = useState(initialSimulation);
  return <div className="@container grid min-w-0 gap-4 text-[#16392e]">
    <div className={row}>
      <div role="group" aria-label="Origem da posição" className="flex flex-wrap rounded-2xl border border-[#dfe5df] bg-white p-1">
        <button type="button" className={mode} aria-pressed={!simulation} onClick={() => simulate(false)}>Clinicorp real</button>
        <button type="button" className={mode} aria-pressed={simulation} onClick={() => simulate(true)}>Simulação</button>
      </div>
      {!simulation && <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#176144]">
        <Eye className="size-4"/>Somente leitura · Apenas Sorocaba</span>}
    </div>
    {simulation ? children : <LivePosition/>}
  </div>;
}

type Reading = SorocabaPosition & { readAt: number };

function collectionPause({ enabled, latest }: Reading) {
  if (latest === "wrong_unit") return "Coleta automática pausada. Confira a unidade da conta do robô no Clinicorp.";
  if (["login_required", "authentication_failed", "challenge", "credentials_missing"].includes(latest)) {
    return "Coleta automática pausada. Confira o acesso do robô ao Clinicorp.";
  }
  return !enabled || latest === "disabled" ? "Coleta automática pausada." : "";
}

function CollectionStatus({ data }: { data: Reading }) {
  const busy = ["queued", "running", "probe_queued", "probe_running"].includes(data.latest);
  const paused = collectionPause(data);
  const captured = data.report?.capturedAt;
  // The server's lease expires after eight minutes, even if cron has yet to record the timeout.
  const expired = busy && data.requestedAt && data.readAt - Date.parse(data.requestedAt) >= 8 * 60_000;
  const stale = captured && (data.readAt - Date.parse(captured) >= 2 * 60 * 60_000 || spDay(new Date(captured)) !== data.today);
  const lastRead = data.latest === "success" || data.latest === "ready";
  const retry = !paused && ((expired && data.latest === "queued") || (lastRead && stale) ||
    ["timeout", "unavailable", "collection_failed"].includes(data.latest));
  const warning = paused || (
    expired ? "A última coleta ficou sem confirmação." :
    busy ? "Nova conferência em andamento." :
    lastRead ? (stale ? "A leitura está atrasada." : "") :
    ["wrong_total", "invalid_report"].includes(data.latest) ? "A última coleta falhou na conferência dos relatórios." :
    "A última coleta não foi concluída.");
  return <div className="grid gap-2" role="status">
    <p className={small}>Última leitura válida do mês · {captured ? atSP(captured) + " (São Paulo)" : "Aguardando coleta"}</p>
    {warning && <p className="rounded-xl bg-[#fff4da] px-3 py-2 text-sm text-[#774415]">
      {warning} {retry && "O robô vai tentar de novo automaticamente. "}
      {captured && (paused || stale || expired
        ? "A posição pode estar desatualizada. Confira pagamentos posteriores à leitura no Clinicorp."
        : "Você está vendo a última posição validada.")}
    </p>}
    {!captured && <p className="flex items-center gap-2 text-sm"><Clock3 className="size-4"/>
      Ainda não há relatório validado para {periodName(data.period)}.</p>}
  </div>;
}

function LivePosition() {
  const [{ data, filters }, setPosition] = useState<{ data?: Reading; filters: Filters }>({ filters: allItems });
  const listHeading = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [reading, setReading] = useState(true);
  useEffect(() => {
    let pending: AbortController | undefined;
    async function load() {
      pending?.abort();
      const controller = pending = new AbortController();
      const { signal } = controller;
      setReading(true);
      try {
        const response = await fetch("/api/hub/sorocaba", {
          method: "POST", cache: "no-store", redirect: "error", signal,
          headers: { "X-Lyvra-Mode": "beta" },
        });
        if (signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          setPosition({ filters: allItems });
          setError("Acesso indisponível. Reabra o beta pelo Hub com suporte autorizado para Sorocaba.");
          return;
        }
        if (!response.ok) throw new Error();
        const next = { ...sorocabaPosition.parse(await response.json()), readAt: Date.now() };
        if (signal.aborted) return;
        setPosition(previous => ({
          data: next,
          filters: previous.data?.period !== next.period || !next.report ||
            (previous.filters.vendor === "missing" && !next.report.missingSuppliers) ? allItems : previous.filters,
        }));
        setError("");
      } catch {
        if (!signal.aborted) {
          setPosition({ filters: allItems });
          setError("Não foi possível conferir a posição real. Tente atualizar a leitura.");
        }
      } finally {
        if (!signal.aborted) setReading(false);
      }
    }
    const visible = () => { if (!document.hidden) void load(); };
    void load();
    const timer = window.setInterval(visible, 5 * 60_000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [attempt]);

  const setFilters = (filters: Filters) => setPosition(previous => ({ ...previous, filters }));
  const onlyMissing = filters.vendor === "missing" && !filters.query && filters.range === "all";
  function showAccounts() {
    setFilters(onlyMissing ? allItems : { ...allItems, vendor: "missing" });
    listHeading.current?.focus({ preventScroll: true });
    listHeading.current?.scrollIntoView({ block: "start" });
  }

  return <div aria-busy={reading} className="grid min-w-0 gap-4">
    <section className={card + " grid gap-3"}>
      <div className={row}>
        <div>
          <p className="eyebrow">CLINICORP · SOROCABA</p>
          <h2 className="font-display mt-1 text-xl font-semibold tracking-tight">Contas a pagar{data && " · " + periodName(data.period)}</h2>
        </div>
        <Button variant="outline" className="rounded-xl" disabled={reading} onClick={() => retry(n => n+1)}>
          <RefreshCw className={reading ? "animate-spin" : ""}/>{reading ? "Consultando…" : "Atualizar leitura"}
        </Button>
      </div>
      {error && <p role="alert" className="rounded-xl bg-[#fff4da] p-3 text-sm text-[#774415]">{error}</p>}
      {data && <CollectionStatus data={data}/>}
      {data?.report && <Totals report={data.report}/>}
      {data?.report && data.report.missingSuppliers > 0 && <div className={row + " rounded-2xl border border-[#f0deb6] bg-[#fff8e9] p-3 text-[#774415]"}>
        <div role="status" className="flex min-w-0 flex-1 basis-64 gap-2">
          <AlertCircle className="mt-0.5 size-4 shrink-0"/>
          <div className="text-sm">
            <h3 className="font-semibold">Cadastro incompleto</h3>
            <p>{count(data.report.missingSuppliers)} sem fornecedor · {money(total(data.report.items.filter(i => i.supplier === null)))}. O total em aberto já inclui esse valor.</p>
            <p className="mt-1 text-[13px] leading-relaxed">No Clinicorp, confira o campo Fornecedor de cada lançamento. Em alguns casos, como impostos, o vínculo pode não se aplicar.</p>
          </div>
        </div>
        <Button variant="outline" className="rounded-xl bg-white" onClick={showAccounts}>
          {onlyMissing ? "Ver todas" : "Ver sem fornecedor"}
        </Button>
      </div>}
      <p className={small}>{data && !collectionPause(data) && "A coleta é agendada mesmo com o LYVRA fechado. "}<strong>Atualizar leitura</strong> consulta o último relatório salvo.</p>
    </section>
    {data?.report && <OpenItems report={data.report} today={data.today} heading={listHeading} filters={filters} setFilters={setFilters}/>}
  </div>;
}

function Totals({ report: r }: { report: SorocabaReport }) {
  return <dl className="grid min-w-0 gap-2 @2xl:grid-cols-3">
    {([["Em aberto", r.openCents, r.items.length], ["Pagas", r.paidCents, r.paidCount],
      ["Total do relatório", r.totalCents, r.items.length + r.paidCount]] as const).map(([name, cents, n], index) =>
      <div key={name} className={"min-w-0 rounded-2xl p-4 " + (index === 0 ? "bg-[#123d32] text-white" : "bg-[#f2f7f4]")}>
        <dt className="text-sm font-medium">{name}</dt>
        <dd className="mt-1 break-words font-display text-xl font-semibold tabular-nums @4xl:text-2xl">{money(cents)}</dd>
        <dd className="mt-1 text-[13px] opacity-85">{count(n)}</dd>
      </div>)}
  </dl>;
}

function OpenItems({ report, today, heading, filters, setFilters }: {
  report: SorocabaReport; today: string; heading: Ref<HTMLHeadingElement>; filters: Filters; setFilters: (next: Filters) => void;
}) {
  const { query, vendor, range } = filters;
  const suppliers = new Map<string, number>();
  for (const { supplier, cents } of report.items) {
    if (supplier !== null) suppliers.set(supplier, (suppliers.get(supplier) ?? 0) + cents);
  }
  const rows = report.items.filter(i =>
    (!vendor || (vendor === "missing" ? !i.supplier : vendor === "known" ? !!i.supplier : i.supplier !== null && "name:" + i.supplier === vendor)) &&
    matchesDate(i.due, today, range) && findText([i.account, i.category, i.supplier].join(" "), query)
  ).sort((a, b) => a.due.localeCompare(b.due) || a.account.localeCompare(b.account, "pt-BR"));
  return <section className={card + " grid gap-4"}>
    <div>
      <h3 ref={heading} tabIndex={-1} className="scroll-mt-24 font-display text-lg font-semibold">Contas em aberto por vencimento</h3>
      <p className={small}>Valores do relatório do mês. O Clinicorp não detalha o saldo restante após pagamentos parciais nesta exportação.</p>
    </div>
    {!report.missingSuppliers && <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="size-4"/>Todas as contas em aberto têm fornecedor nesta leitura.</p>}
    <div className="grid min-w-0 gap-2 @2xl:grid-cols-[1fr_1fr_0.8fr]">
      <label className="relative min-w-0">
        <Search className="pointer-events-none absolute left-3 top-3 size-4 text-[#52695e]"/>
        <input type="search" aria-label="Buscar nas contas" className={field + " pl-9"} placeholder="Buscar conta ou categoria"
          value={query} onChange={e => setFilters({ ...filters, query: e.target.value })}/>
      </label>
      <select aria-label="Fornecedor" className={field} value={vendor} onChange={e => setFilters({ ...filters, vendor: e.target.value })}>
        <option value="">Todos os fornecedores</option>
        <option value="missing" disabled={!report.missingSuppliers}>Sem fornecedor</option>
        <option value="known">Com fornecedor</option>
        {vendor.startsWith("name:") && !suppliers.has(vendor.slice(5)) && <option value={vendor}>Fornecedor fora da posição</option>}
        {[...suppliers].sort(([a], [b]) => a.localeCompare(b, "pt-BR")).map(([name, cents]) =>
          <option key={name} value={"name:" + name}>{name} · {money(cents)}</option>)}
      </select>
      <select aria-label="Vencimento" className={field} value={range} onChange={e => setFilters({ ...filters, range: e.target.value as Range })}>
        {(["all", "late", "today", "week"] as const).map(v => <option key={v} value={v}>{ranges[v]}</option>)}
      </select>
    </div>
    <div className={row}>
      <p role="status" className="text-sm font-semibold tabular-nums">{count(rows.length)} · {money(total(rows))}</p>
      {(vendor || query || range !== "all") && <button className="text-sm font-medium underline underline-offset-4"
        type="button" onClick={() => setFilters(allItems)}>Limpar filtros</button>}
    </div>
    {rows.length ? <ul aria-label="Contas em aberto de Sorocaba" className="min-w-0 divide-y divide-[#e1eae4]">
      {rows.map((i, index) => <li key={index} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-3 text-sm @2xl:grid-cols-[7rem_1.4fr_1fr_auto]">
        <div><time className="tabular-nums" dateTime={i.due}>{when(i.due)}</time>
          {i.due <= today && <span className="ml-2 text-xs font-medium text-amber-900 @2xl:ml-0 @2xl:block">{i.due < today ? "Vencida" : "Vence hoje"}</span>}
        </div>
        <div className="col-span-2 min-w-0 [overflow-wrap:anywhere] @2xl:col-span-1">
          <p className="font-semibold">{i.account}</p>
          <p className={small}>{i.category} · {kinds[i.kind]}</p>
        </div>
        <div className="col-span-2 [overflow-wrap:anywhere] @2xl:col-span-1">
          <span className="sr-only">Fornecedor </span>{i.supplier ?? <span className="text-[13px] font-medium text-[#915509]">Sem fornecedor</span>}
        </div>
        <strong className="col-start-2 row-start-1 text-right font-semibold tabular-nums @2xl:col-start-4">{money(i.cents)}</strong>
      </li>)}
    </ul> : <p className="rounded-2xl bg-[#f2f7f4] p-5 text-center text-sm">Nenhuma conta corresponde aos filtros.</p>}
  </section>;
}
