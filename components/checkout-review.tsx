"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, CircleAlert, FileCheck2, History, LoaderCircle, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatPayAmount as money } from "@/lib/professional-pay";
import { comparePersonNames } from "@/lib/person-name-order";
import {
  checkoutSource, contractLabels, emptyFilters, filterCheckouts, noteLabels, noteState, readCheckoutPages, sourceLabels, stageLabels,
  type Checkout, type CheckoutList,
} from "@/lib/checkout-review";

const day = (value: string) => value.split("-").reverse().join("/");
const localTime = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const selectStyle = "h-10 w-full min-w-0 rounded-xl border bg-white px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-[#00bf63]";
const explanations = {
  review: "Confira no Clinicorp os casos sem checkout localizado, com dados insuficientes ou encaminhados para revisão.",
  open: "O LYVRA confere automaticamente os lançamentos do Clinicorp por unidade, sem precisar de planilha. A lista também inclui conferências da equipe e relatórios anteriores.",
  closed: "Registros que a equipe marcou como concluídos no LYVRA. Abra a ficha para corrigir a conferência.",
};
const stageOptions = { review: "Para conferir", open: "Em aberto", closed: "Concluído" };
const pageSize = 30;

function Coverage({ units }: Pick<CheckoutList, "units">) {
  return <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#52675a]">
    {units.map(unit => <div key={unit.code} className="space-y-1">
      <p><strong>{unit.name}</strong> · {unit.since ? "Orçamentos desde " + day(unit.since) : "Histórico ainda indisponível"}</p>
      {unit.updated_at && <p>Orçamentos do mês atualizados em {localTime.format(new Date(unit.updated_at))}</p>}
      {unit.last_error ? <p role="alert" className="font-medium text-[#9f422a]">Falha na atualização. A lista pode estar incompleta.</p>
        : !unit.since || !unit.updated_at || unit.since.slice(0, 7) > "2016-01"
          ? <p className="font-medium text-[#865319]">Sincronização do histórico em andamento.</p> : null}
    </div>)}
  </div>;
}

type Save = (row: Checkout, field: "stage" | "contract", value: string) => void;

function ReviewDetails({ row, busy, save }: { row: Checkout; busy: boolean; save: Save }) {
  const [draft, setDraft] = useState<{ field: "stage" | "contract"; value: string } | null>(null);
  const reference = row.nezva_signed === null ? "Sem confirmação" : row.nezva_signed ? "Assinado" : "Assinatura pendente";
  return <div id={"details-" + row.id} className="mt-4 space-y-4 rounded-2xl border bg-[#f7faf7] p-4 text-sm">
    <div>
      <h4 className="font-semibold">Observação do orçamento</h4>
      <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap text-[#43594b] [overflow-wrap:anywhere]">
        {row.estimate_found ? row.notes || "Sem observação." : "Observação indisponível. Confira o orçamento no Clinicorp com o nome do paciente, a unidade e a data do lançamento."}
      </p>
      {row.auto_source === "partial" && <p className="mt-2 text-[#865319]">
        A soma dos checkouts localizados ficou abaixo do total. Essa comparação pode divergir do relatório de Pagamentos parciais do Clinicorp.
      </p>}
      {row.auto_source && <p className="mt-2 text-[#43594b]">
        O checkout pode incluir boletos a vencer. Confira o recebimento no Clinicorp.
      </p>}
      {row.report_on && <p className="mt-2 text-[#43594b]">A data de pagamento vem do relatório. Confirme a baixa no Clinicorp.</p>}
    </div>
    <div className="border-y py-3 text-[#43594b]">
      <p><strong>Contrato na ficha do NEZVA</strong> · {reference}{row.nezva_at && " em " + localTime.format(new Date(row.nezva_at))}</p>
      <p className="mt-1">A ficha vale para o paciente nesta unidade. Confira se o documento corresponde ao orçamento deste lançamento.</p>
    </div>
    <p>Registre uma informação por vez. A conferência fica só no LYVRA, sem dar baixa, concluir o checkout no Clinicorp ou alterar o NEZVA.</p>
    <div className="grid gap-4 @2xl:grid-cols-2">
      {(["contract", "stage"] as const).map(field => {
        const label = field === "contract" ? "Contrato de prestação de serviço" : "Situação do checkout";
        const options = field === "contract" ? contractLabels : stageOptions;
        const editing = draft?.field === field;
        return <div key={field} className="min-w-0">
          <label className="block space-y-2 font-semibold">{label}
            <select className={selectStyle + " block font-normal"} disabled={busy || (!!draft && !editing)}
              value={editing ? draft.value : row[field]}
              onChange={event => setDraft(event.target.value === row[field] ? null : { field, value: event.target.value })}>
              {Object.entries(options).map(([key, text]) => <option value={key} key={key}>{text}</option>)}
            </select>
          </label>
          {editing && <div className="mt-2 flex flex-wrap gap-2">
            <Button className="rounded-xl" disabled={busy} onClick={() => save(row, field, draft.value)}>
              {busy ? <LoaderCircle className="animate-spin" /> : <Check />} Salvar no LYVRA
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setDraft(null)}>Cancelar</Button>
          </div>}
        </div>;
      })}
    </div>
  </div>;
}

export function CheckoutReview({ unit }: { unit: string }) {
  const [data, setData] = useState<CheckoutList | null>(null);
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [stage, setStage] = useState<Checkout["stage"]>("open");
  const [filters, setFilters] = useState(emptyFilters);
  const [expanded, setExpanded] = useState("");
  const [visible, setVisible] = useState(pageSize);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const { signal } = controller;
    async function load() {
      try {
        const result = await readCheckoutPages(unit, async (p_unit_code, p_offset) => {
          const response = await getSupabaseBrowserClient().rpc("get_checkout_review", { p_unit_code, p_offset }).abortSignal(signal);
          if (response.error) throw response.error;
          return response.data;
        });
        if (!signal.aborted) setData(result);
      } catch (error) {
        if (signal.aborted) return;
        setData(null);
        setFailure(error instanceof Object && "code" in error && error.code === "42501"
          ? "Seu perfil não tem acesso aos checkouts desta unidade."
          : "Não foi possível conferir a lista completa. Atualize para tentar de novo.");
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [unit, attempt]);

  function reload() {
    setFailure("");
    setBusy(true);
    setAttempt(n => n + 1);
  }

  async function save(row: Checkout, field: "stage" | "contract", value: string) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || busy) return;
    setBusy(true);
    try {
      const response = await getSupabaseBrowserClient().rpc("record_checkout_review", {
        p_id: row.id, p_revision: row.revision, p_field: field, p_value: value,
      });
      if (signal.aborted) return;
      if (response.error) throw response.error;
      const result = response.data;
      if (!result || typeof result !== "object" || !("ok" in result) || result.ok !== true) throw new Error();
      if (field === "stage") setExpanded("");
      toast.success(field === "stage" ? "Situação registrada no LYVRA." : "Conferência do contrato registrada.");
      reload();
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof Object && "code" in error && (error.code === "40001" || error.code === "42501")) {
        toast.error("A ficha ou a permissão mudou. Confira os dados atualizados antes de tentar de novo.");
        setExpanded("");
        reload();
      } else {
        toast.error("Não foi possível confirmar a gravação. Atualize a lista antes de tentar novamente.");
        setBusy(false);
      }
    }
  }

  function change(next: Partial<typeof emptyFilters>, nextStage = stage) {
    setStage(nextStage);
    setFilters({ ...filters, ...next });
    setVisible(pageSize);
    setExpanded("");
  }

  const months = useMemo(() => [...new Set(data?.items.map(row => row.approved_on.slice(0, 7)))].sort().reverse(), [data]);
  const groups = useMemo(() => filterCheckouts(data?.items ?? [], filters), [data, filters]);
  const list = useMemo(() => [...groups[stage]].sort((a, b) =>
    b.approved_on.localeCompare(a.approved_on) || comparePersonNames(a.patient_name, b.patient_name)), [groups, stage]);
  const hasFilters = Object.values(filters).some(Boolean);

  if (failure) return <div role="alert" className="surface-card space-y-3 rounded-3xl p-6 text-sm">
    <CircleAlert className="text-[#9f422a]" /> <p>{failure}</p>
    <Button variant="outline" onClick={reload}><RefreshCw /> Tentar novamente</Button>
  </div>;
  if (!data) return <div role="status" className="surface-card flex items-center gap-2 rounded-3xl p-6 text-sm">
    <LoaderCircle className="size-4 animate-spin" /> Consultando checkouts…
  </div>;

  return <div className="space-y-4" aria-busy={busy}>
    <section className="surface-card space-y-4 rounded-3xl p-4 @2xl:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Coverage units={data.units} />
        <Button onClick={reload} disabled={busy} variant="outline" className="rounded-xl">
          <RefreshCw className={busy ? "animate-spin" : ""} /> {busy ? "Atualizando…" : "Atualizar lista"}
        </Button>
      </div>
      <div className="grid gap-3 border-t pt-4 @md:grid-cols-2 @5xl:grid-cols-[1.4fr_1fr_1fr_1fr_1.2fr]">
        <div className="relative min-w-0 @md:col-span-2 @5xl:col-span-1"><Search className="absolute top-3 left-3 size-4 text-[#72847a]" />
          <Input type="search" className="h-10 rounded-xl pl-9" aria-label="Paciente ou orçamento" placeholder="Paciente ou orçamento"
            value={filters.search} onChange={e => change({ search: e.target.value })} />
        </div>
        <select aria-label="Mês da aprovação ou do lançamento sem orçamento" className={selectStyle} value={filters.month} onChange={e => change({ month: e.target.value })}>
          <option value="">Todos os meses</option>
          {months.map(m => <option key={m} value={m}>{day(m)}</option>)}
        </select>
        <select aria-label="Observação do orçamento" className={selectStyle} value={filters.notes} onChange={e => change({ notes: e.target.value })}>
          <option value="">Observações</option>
          {Object.entries(noteLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Contrato do orçamento" className={selectStyle} value={filters.contract} onChange={e => change({ contract: e.target.value })}>
          <option value="">Todos os contratos</option>
          {Object.entries(contractLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Origem do registro" className={selectStyle} value={filters.source} onChange={e => change({ source: e.target.value })}>
          <option value="">Todas as origens</option>
          <option value="partial">Cálculo do LYVRA</option>
          <option value="explicit">Sinal do Clinicorp</option>
          <option value="report">Relatório</option>
          <option value="manual">Equipe</option>
          <option value="review">Triagem</option>
        </select>
      </div>
    </section>
    <section className="surface-card overflow-hidden rounded-3xl">
      <div className="space-y-3 border-b p-4 @2xl:p-5">
        <div className="flex flex-wrap items-center gap-2">
          {(Object.keys(stageLabels) as Checkout["stage"][]).map(key => <Button key={key} aria-pressed={stage === key}
            onClick={() => change({}, key)} variant={stage === key ? "default" : key === "closed" ? "ghost" : "outline"}
            className="h-10 rounded-xl px-3">
            {key === "closed" && <History />}{stageLabels[key]} <span className="rounded-md bg-current/10 px-1.5 tabular-nums">{groups[key].length}</span>
          </Button>)}
          {hasFilters && <Button variant="ghost" className="ml-auto" onClick={() => change(emptyFilters)}>Limpar filtros</Button>}
        </div>
        <p className="text-sm text-[#52675a]">{explanations[stage]}</p>
      </div>
      {!list.length ? <div role="status" className="grid justify-items-center gap-3 px-5 py-10 text-center text-sm">
        <FileCheck2 className="size-7 text-[#537564]" />
        {hasFilters ? "Nenhum registro corresponde aos filtros nesta lista." : stage === "open"
          ? "Nenhum checkout em aberto nos dados disponíveis." : "Nenhum registro nesta lista com os dados disponíveis."}
        {stage !== "review" && groups.review.length > 0 && <Button variant="outline" onClick={() => change({}, "review")}>Ver casos para conferir</Button>}
      </div> : <ul className="divide-y">
        {list.slice(0, visible).map(row => {
          const open = expanded === row.id;
          const source = checkoutSource(row);
          return <li key={row.id} className="p-4 text-sm @2xl:px-5">
            <div className="grid items-center gap-3 @lg:grid-cols-2 @4xl:grid-cols-[1.4fr_1fr_1fr_auto]">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h3 className="font-semibold">{row.patient_name}</h3>
                <p className="mt-1 text-xs text-[#52675a]">
                  {row.unit_name}{row.estimate_found && " · Aprovação em " + day(row.approved_on)}
                </p>
                <p className="mt-1 text-xs text-[#52675a]">{row.estimate_found ? "Orçamento #" + row.treatment_id : "Orçamento não localizado"}</p>
                <p className={"mt-1 text-xs font-semibold " + (source === "partial" ? "text-[#865319]" : "text-[#2d6862]")}>
                  {sourceLabels[source]}{row.report_on && " · Conferido em " + day(row.report_on)}
                </p>
                {(row.report_on || row.auto_source || !row.estimate_found) && <p className="mt-1 text-xs text-[#52675a]">
                  Lançamento · {row.posted_on ? day(row.posted_on) : row.estimate_found ? "Sem data" : day(row.approved_on)}
                </p>}
                {(row.report_on || row.auto_source) && <p className="mt-1 text-xs text-[#52675a]">
                  {row.report_on ? "Pagamento no relatório" : "Último checkout"} · {row.paid_on ? day(row.paid_on) : "Sem data"}
                </p>}
              </div>
              <div className="min-w-0 tabular-nums">
                <p className="font-semibold">
                  <span className="text-xs font-normal text-[#52675a]">{row.estimate_found ? "Orçamento" : "Total do lançamento"}</span> {money(row.amount_cents)}
                </p>
                <p className="mt-1 text-xs text-[#52675a]">{row.report_on || row.auto_source || !row.estimate_found
                  ? "Valor localizado · " + money(row.checkout_cents)
                  : row.checkout_cents ? "Checkout parcial · " + money(row.checkout_cents) : "Sem checkout localizado"}</p>
              </div>
              <div className="space-y-1.5">
                <span className={"inline-block rounded-lg px-2 py-1 text-xs font-semibold " + (row.contract === "signed"
                  ? "bg-[#e4f8ee] text-[#006539]" : row.contract === "pending" ? "bg-[#fff1db] text-[#825111]" : "bg-[#eff3ed] text-[#465b50]")}>
                  Contrato · {contractLabels[row.contract]}
                </span>
                {row.nezva_signed !== null && <p className="text-xs text-[#52675a]">
                  Ficha do NEZVA · {row.nezva_signed ? "Assinado" : "Assinatura pendente"}
                </p>}
                <p className="text-xs text-[#52675a]">{noteLabels[noteState(row)]}</p>
              </div>
              <Button variant={open ? "secondary" : "outline"} className="h-10 rounded-xl" aria-expanded={open}
                aria-label={(open ? "Fechar ficha de " : row.estimate_found ? "Conferir orçamento de " : "Conferir lançamento de ") + row.patient_name + " em " + row.unit_name + " de " + day(row.approved_on)}
                aria-controls={open ? "details-" + row.id : undefined} onClick={() => setExpanded(open ? "" : row.id)}>
                {open ? "Fechar ficha" : "Conferir"} <ChevronDown className={open ? "rotate-180" : ""} />
              </Button>
            </div>
            {open && <ReviewDetails key={row.revision} row={row} busy={busy} save={save} />}
          </li>;
        })}
      </ul>}
      {visible < list.length && <div className="border-t p-4 text-center">
        <Button variant="outline" onClick={() => setVisible(n => n + pageSize)}>Mostrar mais · {visible} de {list.length}</Button>
      </div>}
    </section>
  </div>;
}
