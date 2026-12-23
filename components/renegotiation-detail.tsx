"use client";

import { useCallback, useState, useEffect, type FormEvent } from "react";
import { CircleAlert, LoaderCircle, RefreshCw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { contactChannels } from "@/lib/collection-followup";
import { returnAmount as money, returnDate as date } from "@/lib/collection-returns";
import type { AgreementChange, AgreementDetail, AgreementPart, Title } from "@/lib/renegotiations";
import { useClinicorpCaseVerification } from "@/lib/use-clinicorp-case-verification";

type DetailProps = {
  detail: AgreementDetail;
  onSave: (change: AgreementChange) => Promise<void>;
  onClose: () => void;
  busy: boolean;
  initialAction?: "contact" | "close";
  initialNote?: string;
};
type Draft = { id: string | null; due: string; value: string };

const field = "block min-w-0 space-y-1.5 text-xs font-semibold text-[#41554b]";
const input = "w-full min-w-0 rounded-xl bg-white font-normal";
const select = "h-10 w-full min-w-0 truncate rounded-xl border border-[#d5ded6] bg-white px-2 text-sm font-normal";
const box = "min-w-0 space-y-3 rounded-2xl border border-[#dfe7df] p-3 sm:p-4";
const hint = "text-xs leading-5 text-[#58685f]";
const warning = "flex items-start gap-2 rounded-xl bg-[#fff5df] p-3 text-sm leading-5 text-[#764f19]";
const button = "h-auto min-h-10 rounded-xl whitespace-normal bg-[#183b32] text-white hover:bg-[#235441]";
const status = { open: "Aberto", paid: "Pago", cancelled: "Cancelado", unknown: "A conferir" };
const titleText = (t: Title) => t.id.startsWith("prior:")
  ? `Vencimento original · ${date(t.due)} · ${money(t.amount)} · nº ${t.id.slice(6)}`
  : `${date(t.due)} · ${money(t.amount)} · ${status[t.state]}${t.paidDay ? " em " + date(t.paidDay) : ""} · nº ${t.id}`;
const optionText = (t: Title) => (t.suggested ? "Sugestão · " : "") + titleText(t);
const toDraft = (p: { id: string | null; due: string; amount: number }): Draft =>
  ({ id: p.id, due: p.due, value: p.amount.toFixed(2).replace(".", ",") });

function cents(value: string) {
  const n = value.trim().replace(/^R\$\s*/, "");
  const raw = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(n) ? n.replaceAll(".", "") : n;
  if (!/^\d{1,10}([,.]\d{1,2})?$/.test(raw)) return 0;
  return Math.round(Number(raw.replace(",", ".")) * 100);
}

// Anchor to the first due date, even when a shorter month intervenes.
function schedule(total: number, count: number, start: string): Draft[] {
  const [year, month, day] = start.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => {
    const lastDay = new Date(Date.UTC(year, month + i, 0)).getUTCDate();
    const due = new Date(Date.UTC(year, month - 1 + i, Math.min(day, lastDay))).toISOString().slice(0, 10);
    const amount = (Math.floor(total / count) + Number(i < total % count)) / 100;
    return toDraft({ id: null, due, amount });
  });
}

function VerifyTitle({ title, report }: { title: Title; report: (id: string, expiry: number) => void }) {
  const { verification: v, retry } = useClinicorpCaseVerification(title.caseId);
  const matches = v.state === "ready" && v.dueDate === title.due &&
    Math.round(v.amount * 100) === Math.round(title.amount * 100);
  const expires = v.state === "ready" && matches ? v.expiresAt : 0;
  useEffect(() => {
    report(title.id, expires);
    return () => report(title.id, 0);
  }, [report, title.id, expires]);
  const messages = {
    ready: matches ? "Conferido" : "Valor ou data mudou. Abra a ficha novamente.",
    checking: "Conferindo no Clinicorp…",
    missing_reference: "Sem referência no Clinicorp",
    closed: "Saiu da régua",
    slow: "A conferência está demorando",
    failed: "Falha na conferência",
  };
  return <div className="flex flex-wrap items-center gap-2 text-xs" role="status">
    <span className={expires ? "text-[#137044]" : "text-[#805721]"}>{messages[v.state]}</span>
    {["slow", "failed", "missing_reference"].includes(v.state) &&
      <Button size="sm" type="button" variant="outline" onClick={retry}><RefreshCw /> Repetir</Button>}
  </div>;
}

function Installments({ parts, day, promised, offer, historical, options, setParts }: {
  parts: Draft[]; day: string; promised: string; offer: number; historical: boolean;
  options: Title[]; setParts: (parts: Draft[]) => void;
}) {
  const [count, setCount] = useState("1");
  const [firstDue, setFirstDue] = useState("");
  const start = firstDue || promised;
  const n = Number(count);
  const valid = Number.isInteger(n) && n > 0 && n <= 120 && offer >= n && start && start >= day && start.length === 10;
  const total = parts.reduce((s, part) => s + cents(part.value), 0);
  const remaining = options.filter(t => !parts.some(p => p.id === t.id))
    .sort((a, b) => Number(!!b.suggested) - Number(!!a.suggested));
  function update(i: number, item: Draft) {
    setParts(parts.map((current, index) => index === i ? item : current));
  }
  return <section className={box}>
    <h3 className="font-semibold">Boletos do acordo</h3>
    <p className={hint}>Adicione na ordem de vencimento. O primeiro boleto segue a data combinada com o paciente. As demais parcelas seguem seus vencimentos.</p>
    <label className={field}>Adicionar boleto do Clinicorp
      <select className={select} value="" disabled={!remaining.length || parts.length >= 120} onChange={e => {
        const title = remaining.find(t => t.id === e.target.value);
        if (title) setParts([...parts, toDraft(title)].sort((a, b) => a.due.localeCompare(b.due)));
      }}>
        <option value="">{remaining.length ? "Selecione o boleto" : "Nenhum outro boleto disponível"}</option>
        {remaining.map(t => <option key={t.id} value={t.id}>{optionText(t)}</option>)}
      </select>
    </label>
    {historical ? <p className={hint}>Confira as sugestões no Clinicorp e vincule todos os boletos do acordo. Se o vencimento mudou, o mesmo número pode constar na dívida original e no novo boleto.</p> :
      !parts.length ? <details className="rounded-xl bg-[#f3f7f4] p-3">
        <summary className="cursor-pointer font-medium text-[#21563c]">Boletos ainda não disponíveis no Clinicorp?</summary>
        <p className={`my-2 ${hint}`}>Monte o cronograma e confira cada data e valor. Para reconhecer baixas automáticas, vincule os boletos depois.</p>
        <div className="grid items-end gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
          <label className={field}>Parcelas
            <Input className={input} type="number" min="1" max="120" value={count} onChange={e => setCount(e.target.value)} />
          </label>
          <label className={field}>1º vencimento
            <Input className={input} type="date" min={day} value={start} onChange={e => setFirstDue(e.target.value)} />
          </label>
          <Button variant="outline" type="button" className="rounded-xl" disabled={!valid}
            onClick={() => setParts(schedule(offer, n, start))}>Montar parcelas</Button>
        </div>
      </details> : null}
    {!!parts.length && <>
      <ol className="max-h-72 divide-y overflow-y-auto rounded-xl border">
        {parts.map((part, i) => <li key={i} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 p-2">
          <span className="text-xs font-bold">{i + 1}ª</span>
          {part.id ? <div className="min-w-0">
            <p className="font-medium tabular-nums">{date(part.due)} · {money(cents(part.value) / 100)}</p>
            <p className={`break-all ${hint}`}>Clinicorp nº {part.id}</p>
          </div> : <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <label className={field}>Vencimento
              <Input type="date" required min={day} value={part.due} className={input} onChange={e => update(i, { ...part, due: e.target.value })} />
            </label>
            <label className={field}>Valor (R$)
              <Input inputMode="decimal" required value={part.value} className={input} onChange={e => update(i, { ...part, value: e.target.value })} />
            </label>
          </div>}
          <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remover parcela ${i + 1}`}
            onClick={() => setParts(parts.filter((_, j) => i !== j))}><X /></Button>
        </li>)}
      </ol>
      <div className="flex flex-wrap justify-between gap-2 text-xs font-semibold" aria-live="polite">
        <span>{parts.length} {parts.length === 1 ? "parcela" : "parcelas"} · {money(total / 100)}</span>
        {offer > 0 && total !== offer && <span className="text-[#9b4d3e]">{total < offer ? "Faltam" : "Excedem"} {money(Math.abs(offer - total) / 100)}</span>}
      </div>
    </>}
  </section>;
}

function Proposal({ detail, onSave, busy, initialAction, initialNote }: DetailProps) {
  const { row, originals, choices, today } = detail;
  const historical = row.status === "review";
  const [action, setAction] = useState<"contact" | "close" | "dismiss">(historical ? "close" : initialAction ?? "contact");
  const [channel, setChannel] = useState<keyof typeof contactChannels | "">("");
  const [checked, setChecked] = useState(() => originals.filter(t => !t.blocked).map(t => t.id));
  const [day, setDay] = useState(historical ? row.day : today);
  const [value, setValue] = useState(row.offered?.toFixed(2).replace(".", ",") ?? "");
  const [promised, setPromised] = useState(row.promised ?? "");
  const [parts, setParts] = useState<Draft[]>([]);
  const [note, setNote] = useState(initialNote ?? "");
  const [dismissal, setDismissal] = useState("");
  const [error, setError] = useState("");
  const [expiry, setExpiry] = useState<Record<string, number>>({});
  const report = useCallback((id: string, at: number) => setExpiry(old =>
    old[id] === at ? old : { ...old, [id]: at }), []);
  const all = [...new Map([...choices, ...originals].map(t => [t.id, t])).values()].sort((a, b) => a.due.localeCompare(b.due));
  const possible = all.filter(t => originals.some(o => o.id === t.id) ||
    (t.due < day && (historical ? !t.paidDay || t.paidDay >= day : t.caseId && t.state === "open")));
  const selected = action === "contact" ? originals : possible.filter(t => checked.includes(t.id));
  const options = all.filter(t => !t.blocked && !selected.some(o => o.id === t.id) &&
    t.due >= day && (t.state === "open" || (t.state === "paid" && t.paidDay && t.paidDay >= day)));
  const offer = cents(value);
  const selectedTotal = selected.reduce((sum, t) => sum + Math.round(t.amount * 100), 0);
  const noteRequired = historical || action === "contact";
  const blocked = selected.some(t => t.blocked) || (!historical && originals.some(t => t.blocked));
  const pending = !historical && selected.some(t => !expiry[t.id]);

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (busy) return;
    const text = (action === "dismiss" ? dismissal : note).trim();
    if ((noteRequired || text) && text.length < 3) return setError("Descreva o contato ou a conferência em pelo menos 3 caracteres.");
    if (action === "dismiss") return void onSave({ action, note: text });
    if (!selected.length || selected.length > 120 || selected.some(t => t.due >= day || t.blocked || (t.paidDay && t.paidDay < day)))
      return setError("Selecione as parcelas que já estavam vencidas no dia do acordo e disponíveis para negociação.");
    if (!historical && selected.some(t => !expiry[t.id] || expiry[t.id] <= performance.now()))
      return setError("Aguarde a conferência de todos os boletos no Clinicorp.");
    if ((action === "close" || value.trim()) && !offer) return setError("Informe o valor total oferecido com até duas casas decimais.");
    const base = { note: text, day, originals: selected.map(t => t.id), offered: offer ? offer / 100 : undefined };
    if (action === "contact") {
      if (!channel) return setError("Selecione o canal do contato.");
      return void onSave({ ...base, action, channel });
    }
    if (!parts.length || parts.some((p, i) => !cents(p.value) || p.due < day || (i > 0 && parts[i - 1].due > p.due)))
      return setError("Inclua as parcelas com valores positivos e em ordem de vencimento.");
    if (parts.some(p => p.id ? !options.some(t => t.id === p.id) : historical))
      return setError("Confira os vínculos dos novos boletos com o acordo.");
    if (parts.reduce((s, p) => s + cents(p.value), 0) !== offer)
      return setError("A soma das parcelas precisa ser igual ao total oferecido.");
    void onSave({ ...base, action, promised, parts: parts.map(p => ({ id: p.id, due: p.due, amount: cents(p.value) / 100 })) });
  }

  const modes = historical ? (row.id.startsWith("x:") ? (["close"] as const) : (["close", "dismiss"] as const)) : (["contact", "close"] as const);
  return <form onSubmit={submit}>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      {historical && <p className={warning}><CircleAlert className="mt-0.5 size-4 shrink-0" />Confira os boletos e a data do acordo. O histórico registra quem fez a conferência separadamente de quem negociou.</p>}
      <div className="flex flex-wrap gap-1 rounded-xl bg-[#f1f4f0] p-1">
        {modes.map(mode => <Button type="button" key={mode} variant="ghost" aria-pressed={mode === action}
          className="grow rounded-lg px-2 text-xs aria-pressed:bg-white aria-pressed:text-[#137044] aria-pressed:shadow-sm sm:text-sm"
          onClick={() => { setError(""); setAction(mode); }}>
          {mode === "dismiss" ? "Descartar indício" : mode === "contact" ? "Registrar contato" : historical ? "Conferir acordo" : "Fechar acordo"}
        </Button>)}
      </div>
      {action !== "dismiss" && <>
        {historical && <label className={field}>Data do acordo
          <Input className={input} type="date" required min="2026-01-01" max={today} value={day} onChange={e => setDay(e.target.value)} />
        </label>}
        <section className={box}>
          <div className="flex flex-wrap justify-between gap-1 font-semibold">
            <h3>Boletos em atraso</h3><span>{selected.length} {selected.length === 1 ? "selecionado" : "selecionados"} · {money(selectedTotal / 100)}</span>
          </div>
          {action === "close" && <p className={hint}>Marque apenas os boletos da dívida original. Um boleto só pode ser renegociado uma vez.</p>}
          <ul className="max-h-52 divide-y overflow-y-auto">
            {(action === "contact" ? originals : possible).map(t => {
              const included = selected.some(o => o.id === t.id);
              const alternateSelected = !included && selected.some(o => o.id.replace(/^prior:/, "") === t.id.replace(/^prior:/, ""));
              return <li key={t.id} className="space-y-1 py-2">
                <label className="flex items-center gap-2 break-all">
                  {action === "close" && <input type="checkbox" className="size-4 shrink-0 accent-[#137044]" checked={included}
                    disabled={t.blocked || alternateSelected || (!historical && originals.some(o => o.id === t.id))}
                    onChange={e => setChecked(e.target.checked ? [...checked, t.id] : checked.filter(id => id !== t.id))} />}
                  {titleText(t)}
                </label>
                {t.blocked && <p className="text-xs text-[#9b4d3e]">Já vinculado a uma renegociação</p>}
                {alternateSelected && <p className={hint}>Este boleto já foi selecionado pelo outro vencimento.</p>}
                {!historical && included && !t.blocked && (t.caseId ?
                  <VerifyTitle title={t} report={report} /> : <p className="text-xs text-[#9b4d3e]">Sem vínculo com a régua</p>)}
              </li>;
            })}
          </ul>
          {action === "close" && !possible.length && <p className={hint}>Nenhum boleto anterior a essa data foi localizado. Confira a data do acordo.</p>}
        </section>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={field}>Valor total oferecido (R$){action === "contact" && " · opcional"}
            <Input inputMode="decimal" className={input} placeholder="0,00" required={action === "close"} value={value} onChange={e => setValue(e.target.value)} />
          </label>
          {action === "contact" && <label className={field}>Canal do contato
            <select required className={select} value={channel} onChange={e => setChannel(e.target.value as typeof channel)}>
              <option value="">Selecione o canal</option>
              {Object.entries(contactChannels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>}
          {action === "close" && <label className={field}>Data combinada do 1º pagamento
            <Input type="date" required className={input} min={day} value={promised} onChange={e => setPromised(e.target.value)} />
          </label>}
        </div>
        {action === "close" && <Installments parts={parts} options={options} historical={historical}
          day={day} promised={promised} offer={offer} setParts={setParts} />}
      </>}
      <label className={field}>{action === "dismiss" ? "Por que este registro não é um acordo?" : historical ? "Como o acordo foi confirmado?" : "Resumo do contato e da proposta"}
        <Textarea className={input} value={action === "dismiss" ? dismissal : note} required={noteRequired} minLength={3} maxLength={1000}
          onChange={e => (action === "dismiss" ? setDismissal : setNote)(e.target.value)}
          placeholder={noteRequired ? "Registre o que foi conferido ou combinado" : "Observação opcional"} />
      </label>
      {action === "close" && <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" required className="mt-0.5 size-4 shrink-0 accent-[#137044]" key={JSON.stringify([checked, parts, day, promised, offer])} />
        Conferi a dívida original, as parcelas e a data combinada. Os boletos do acordo ficarão bloqueados para nova renegociação.
      </label>}
      {error && <p role="alert" className="text-sm text-[#9b4d3e]">{error}</p>}
      <Button type="submit" className={`w-full ${button}`} disabled={busy || (action !== "dismiss" && (pending || blocked || !selected.length))}>
        {busy && <LoaderCircle className="animate-spin" />}
        {action === "contact" ? "Salvar contato" : action === "dismiss" ? "Confirmar descarte" : historical ? "Confirmar acordo histórico" : "Concluir renegociação"}
      </Button>
    </fieldset>
  </form>;
}

function Agreement({ detail, busy, onSave }: DetailProps) {
  const { row, today, choices, originals } = detail;
  const [adjusting, setAdjusting] = useState<AgreementPart | null>(null);
  const [links, setLinks] = useState<Record<number, string>>({});
  const [day, setDay] = useState(today);
  const [note, setNote] = useState("");
  const linking = Object.values(links).some(Boolean);
  const pending = row.parts.some(p => !p.id);
  const available = choices.filter(t => !t.blocked && !originals.some(o => o.id === t.id) &&
    !row.parts.some(p => p.id === t.id) && (t.state === "open" || (t.state === "paid" && t.paidDay && t.paidDay >= row.day)));
  const covered = row.parts.filter(p => p.paidDay).length;
  return <fieldset className="min-w-0 space-y-4" disabled={busy}>
    <section className="grid grid-cols-2 gap-3 rounded-2xl bg-[#edf5ef] p-4 text-sm tabular-nums sm:grid-cols-4">
      {[
        ["Dívida original", money(row.original)], ["Acordo", row.offered == null ? "—" : money(row.offered)],
        ["Recebido", money(row.received)], ["Parcelas pagas", `${covered} de ${row.parts.length}`],
      ].map(([label, amount]) => <div key={label}><p className={hint}>{label}</p><p className="font-semibold">{amount}</p></div>)}
    </section>
    {row.late > 0 && <p role="alert" className="rounded-xl bg-[#fae8e3] p-3 font-medium text-[#843a2d]">
      {row.late === 1 ? "Uma parcela em atraso." : `${row.late} parcelas em atraso.`} Os boletos deste acordo não podem ser renegociados novamente.
    </p>}
    <details className={box}>
      <summary className="cursor-pointer font-semibold">Boletos originais · {originals.length}</summary>
      <ul className="max-h-52 divide-y overflow-y-auto">{originals.map(t => <li className="break-all py-2" key={t.id}>{titleText(t)}</li>)}</ul>
    </details>
    <section className={box}>
      <h3 className="font-semibold">Parcelas do acordo</h3>
      {row.promised && <p>Primeiro pagamento combinado para <strong>{date(row.promised)}</strong></p>}
      {pending && <p className={warning}>Vincule cada parcela ao boleto correspondente para acompanhar a baixa automática. Só aparecem boletos com o mesmo valor e vencimento.</p>}
      <ol className="divide-y divide-[#e1e8e1]">
        {row.parts.map(p => {
          const due = p.number === 1 && row.promised ? row.promised : p.due;
          const paidLate = p.paidDay && p.paidDay > due;
          const label = p.paidDay ? `Pago${paidLate ? " em atraso" : ""} em ${date(p.paidDay)}` :
            p.overdue ? "Não pago · em atraso" : p.review ? "A conferir" : "Aguardando";
          const matching = available.filter(t => t.due === p.due && Math.round(t.amount * 100) === Math.round(p.amount * 100)
            && (!Object.values(links).includes(t.id) || links[p.number] === t.id));
          return <li key={p.number} className="space-y-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold tabular-nums">{p.number}ª · {money(p.amount)} <span className="font-normal">· Vencimento {date(p.due)}</span></p>
                <p className={`break-all ${hint}`}>{p.id ? `Clinicorp nº ${p.id}` : "Sem vínculo"}{p.manual && " · Baixa manual no LYVRA"}</p>
              </div>
              <span className={`rounded-lg px-2 py-1 text-xs font-medium ${p.paidDay ? "bg-[#e3f7ed] text-[#13633c]" :
                p.overdue ? "bg-[#fae8e3] text-[#843a2d]" : "bg-[#fff5df] text-[#764f19]"}`}>{label}</span>
            </div>
            {p.review && p.id && <p className="text-xs text-[#845718]">Confira a situação do boleto no Clinicorp.</p>}
            {!p.id && row.canEdit && <label className={field}>Vincular {p.number}ª parcela
              <select className={select} disabled={!!adjusting || !matching.length} value={links[p.number] || ""}
                onChange={e => setLinks({ ...links, [p.number]: e.target.value })}>
                <option value="">{matching.length ? "Selecionar boleto correspondente" : "Sem boleto correspondente disponível"}</option>
                {matching.map(t => <option key={t.id} value={t.id}>{optionText(t)}</option>)}
              </select>
            </label>}
            {row.canEdit && ((!p.paidDay && (!p.id || !p.review)) || p.manual) && !adjusting && !linking &&
              <Button type="button" variant="outline" size="sm" className="h-auto rounded-xl py-2 whitespace-normal"
                onClick={() => { setAdjusting(p); setNote(""); setDay(today); }}>
                {p.manual ? "Desfazer baixa manual" : "Registrar baixa manual"}
              </Button>}
            {adjusting?.number === p.number && <form className="space-y-3 rounded-xl border bg-[#f8faf8] p-3" onSubmit={e => {
              e.preventDefault();
              if (busy || note.trim().length < 3) return;
              void onSave({ action: p.manual ? "undo" : "manual", number: p.number, note: note.trim(), day: p.manual ? undefined : day });
            }}>
              <p className="font-medium">{p.manual ? "Desfazer a baixa" : "Confirmar o recebimento"} de {money(p.amount)} na {p.number}ª parcela?</p>
              <p className={hint}>A alteração fica registrada no histórico deste acordo no LYVRA. O registro no Clinicorp permanece como está.</p>
              {!p.manual && <label className={field}>Data do pagamento
                <Input type="date" className={input} required value={day} min={row.day} max={today} onChange={e => setDay(e.target.value)} />
              </label>}
              <label className={field}>Justificativa
                <Textarea className={input} required value={note} minLength={3} maxLength={1000} onChange={e => setNote(e.target.value)} />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" className={button} disabled={note.trim().length < 3}>
                  {busy && <LoaderCircle className="animate-spin" />}{p.manual ? "Confirmar correção" : "Confirmar recebimento"}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setAdjusting(null)}>Cancelar</Button>
              </div>
            </form>}
          </li>;
        })}
      </ol>
      {linking && <Button type="button" className={button} onClick={() => void onSave({
        action: "link", note: "Vínculo de parcelas conferido no Clinicorp.",
        parts: row.parts.map(p => ({ id: p.id || links[p.number] || null, amount: p.amount, due: p.due })),
      })}>{busy && <LoaderCircle className="animate-spin" />}Salvar vínculos</Button>}
    </section>
  </fieldset>;
}

const timestamp = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

export function RenegotiationDetail(props: DetailProps) {
  const { detail, onClose, busy } = props;
  const { row, events } = detail;
  const existing = row.parts.length > 0;
  const label = existing ? "Acordo" : row.status === "review" ? "Indício de renegociação" : "Negociação";
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto rounded-3xl p-4 text-sm text-[#263c30] sm:max-w-2xl sm:p-6"
      onInteractOutside={e => e.preventDefault()} showCloseButton={!busy}>
      <DialogHeader className="pr-5 text-left">
        <p className="eyebrow">{row.unit} · {label}</p>
        <DialogTitle className="font-display text-xl leading-tight break-words text-[#192820] sm:text-2xl">{row.patient}</DialogTitle>
        <DialogDescription>{date(row.day)} · {row.responsible || "Responsável não identificado"}</DialogDescription>
      </DialogHeader>
      {row.reason && <p className={`break-words ${warning}`}>{row.reason}</p>}
      {!!events.length && <details className={box} open={row.status === "review" && !existing}>
        <summary className="cursor-pointer font-semibold">Histórico · {events.length}</summary>
        <ol className="max-h-48 divide-y overflow-y-auto">
          {events.map((event, i) => <li key={i} className="py-2">
            <p className={hint}>{timestamp.format(new Date(event.at))} · {event.author || "Autoria não identificada"}</p>
            <p className="mt-1 break-words whitespace-pre-wrap">{event.note}</p>
          </li>)}
        </ol>
      </details>}
      {existing ? <Agreement key={row.id} {...props} /> : row.canEdit ? <Proposal key={row.id} {...props} /> :
        <section className={box}><h3 className="font-semibold">Boletos originais · {detail.originals.length}</h3>
          {detail.originals.map(t => <p key={t.id} className="break-all">{titleText(t)}</p>)}
          <p className={hint}>Seu acesso permite consultar este registro.</p>
        </section>}
      <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Voltar</Button>
    </DialogContent>
  </Dialog>;
}
