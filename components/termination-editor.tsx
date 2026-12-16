"use client";

import { useRef, useState, type FormEvent } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatPayAmount as money, payCents, payToday } from "@/lib/professional-pay";
import { directions, monthlyDue, splitAmount, terminationSchema, type Termination, type TerminationList } from "@/lib/patient-terminations";

type Entry = { value: string; due: string; paid: boolean; paidOn: string };
type EditorProps = {
  initial: Termination | null;
  units: TerminationList["units"];
  onSaved: (row: Termination) => void;
  onClose: () => void;
  onReload: () => void;
};

const amountText = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
const centsOf = (input: string) => payCents(input.trim().replace(/^(\d+)\.(\d{1,2})$/, "$1,$2"));
const selectStyle = "h-10 w-full min-w-0 rounded-xl border bg-white px-2 text-sm font-normal disabled:bg-[#eef1ed]";
const inputStyle = "h-10 min-w-0 rounded-xl bg-white font-normal";
const labelStyle = "grid min-w-0 content-start gap-1.5 text-sm font-medium text-[#34493e]";

export function TerminationEditor({ initial, units, onSaved, onClose, onReload }: EditorProps) {
  const today = payToday();
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const [name, setName] = useState(initial?.patient_name ?? "");
  const [unitId, setUnitId] = useState(initial?.unit_id ?? (units.length === 1 ? units[0].id : 0));
  const [cancelled, setCancelled] = useState(initial?.cancelled_on ?? today);
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [signed, setSigned] = useState(initial?.signed ?? false);
  const [signedOn, setSignedOn] = useState(initial?.signed_on ?? "");
  const [direction, setDirection] = useState<Termination["direction"] | "">(initial?.direction ?? "");
  const [method, setMethod] = useState(initial?.method ?? "");
  const [amount, setAmount] = useState(initial?.total_cents ? amountText(initial.total_cents) : "");
  const [split, setSplit] = useState((initial?.parts.length ?? 0) > 1);
  const [count, setCount] = useState(String(Math.max(2, initial?.parts.length ?? 0)));
  const [entries, setEntries] = useState<Partial<Entry>[]>(() => initial?.parts.map(p => ({
    value: amountText(p.cents), due: p.due_on ?? (initial.parts[0].due_on ? "" : undefined), paid: p.paid, paidOn: p.paid_on ?? "",
  })) ?? []);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const posting = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const hasValue = direction === "receive" || direction === "refund";
  const refund = direction === "refund";
  const total = hasValue ? centsOf(amount) ?? 0 : 0;
  const size = split ? Number(count) : 1;
  const amounts = split && size < 2 ? [] : splitAmount(total, size);
  const parts = amounts.map((cents, i) => ({
    value: entries[i]?.value ?? amountText(cents),
    due: entries[i]?.due ?? monthlyDue(entries[0]?.due ?? "", i) ?? "",
    paid: entries[i]?.paid ?? false,
    paidOn: entries[i]?.paidOn ?? "",
  }));
  const sum = parts.reduce((acc, part) => acc + (centsOf(part.value) ?? 0), 0);
  const paidCount = parts.filter(p => p.paid).length;
  const paidTotal = parts.reduce((acc, p) => acc + (p.paid ? centsOf(p.value) ?? 0 : 0), 0);
  const posted = initial?.parts.some(p => p.paid) ?? false;
  const locked = posted || paidCount > 0;
  const undo = initial?.parts.some((p, i) => p.paid && !parts[i]?.paid);
  const [confirmedUndo, setConfirmedUndo] = useState(false);

  function changePart(i: number, change: Partial<Entry>) {
    setEntries(current => {
      const next = [...current];
      next[i] = { ...next[i], ...change };
      return next;
    });
    if (change.paid !== undefined) setConfirmedUndo(false);
  }

  function resetDivision() {
    setEntries(old => old.map(entry => ({ ...entry, value: undefined })));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (posting.current || conflict) return;
    if (!unitId || !name.trim() || !cancelled || !reason.trim() || !direction) {
      setError("Informe a unidade, o nome, a data, o motivo e o tipo de acerto.");
      return;
    }
    if (hasValue && (!parts.length || !method.trim())) {
      setError("Confira o valor total, a forma de pagamento e a quantidade de parcelas.");
      return;
    }
    if (hasValue && (sum !== total || parts.some(p => !centsOf(p.value)))) {
      setError("Cada parcela precisa ter valor positivo e a soma deve bater com o total.");
      return;
    }
    if (undo && !confirmedUndo) {
      setError("Confirme a reabertura da parcela antes de salvar.");
      return;
    }
    const draft = terminationSchema.safeParse({
      id, revision: initial?.revision ?? 0, patient_name: name, unit_id: unitId, reason,
      cancelled_on: cancelled, signed, signed_on: signed && signedOn ? signedOn : null,
      direction, total_cents: total, method: hasValue ? method : null,
      parts: parts.map(p => ({ cents: centsOf(p.value), due_on: p.due || null,
        paid: p.paid, paid_on: p.paid && p.paidOn ? p.paidOn : null })),
    });
    if (!draft.success) {
      setError("Confira os campos e use datas válidas.");
      return;
    }
    posting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await getSupabaseBrowserClient().rpc("save_patient_termination", { p_record: draft.data });
      if (result.error) {
        const code = result.error.code;
        setConflict(code === "40001");
        setError(["42501", "40001", "22023"].includes(code) ? result.error.message : "Não foi possível salvar. Confira os dados e tente novamente.");
        return;
      }
      onSaved(terminationSchema.parse(result.data));
    } catch {
      setError("Não foi possível confirmar o salvamento. Tente novamente ou atualize a lista.");
    } finally {
      posting.current = false;
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    if (dirty) setDiscard(true);
    else onClose();
  }

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent showCloseButton={!busy} className="flex max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-none flex-col gap-0 overflow-clip rounded-3xl bg-[#fcfdfb] p-0 sm:max-w-3xl">
      <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left">
        <DialogTitle className="font-display text-2xl">{initial ? "Acompanhar distrato" : "Novo distrato"}</DialogTitle>
        <DialogDescription>Registro manual. Nenhum pagamento ou estorno bancário será realizado.</DialogDescription>
      </DialogHeader>
      <form className="flex min-h-0 flex-col overflow-clip" onSubmit={submit} onChange={() => { setDirty(true); setDiscard(false); setError(""); }}>
        <div className="min-h-0 flex-auto overflow-y-auto overscroll-contain p-5">
          <fieldset disabled={busy || conflict} className="min-w-0 space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={labelStyle}>Unidade
                <select required disabled={!!initial} className={selectStyle} value={unitId || ""} onChange={e => setUnitId(Number(e.target.value))}>
                  <option value="">Selecione a unidade</option>
                  {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
              <label className={labelStyle}>Data do cancelamento
                <Input className={inputStyle} required type="date" max={today} value={cancelled} onChange={e => setCancelled(e.target.value)} />
              </label>
              <label className={labelStyle + " sm:col-span-2"}>Nome do paciente
                <Input className={inputStyle} required maxLength={250} value={name} onChange={e => setName(e.target.value)} placeholder="Nome completo" />
              </label>
              <label className={labelStyle + " sm:col-span-2"}>Motivo do cancelamento
                <Textarea className="min-h-16 rounded-xl bg-white font-normal" required maxLength={4000} value={reason} onChange={e => setReason(e.target.value)} placeholder="Descreva o motivo do distrato" />
              </label>
            </div>
            <div className="grid items-center gap-3 rounded-2xl bg-[#edf5ef] px-4 py-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
                <input className="size-5 shrink-0 accent-[#167449]" type="checkbox" checked={signed} onChange={e => setSigned(e.target.checked)} />
                Paciente já assinou o distrato
              </label>
              {signed ? <label className={labelStyle}>Data da assinatura (opcional)
                <Input type="date" className={inputStyle} max={today} value={signedOn} onChange={e => setSignedOn(e.target.value)} />
              </label> : <span className="text-xs text-[#536e5b] sm:text-right">Assinatura pendente</span>}
            </div>
            <div className="space-y-3">
              <h3 className="font-display text-xl font-semibold">Acerto financeiro</h3>
              <label className={labelStyle}>Quem precisa pagar?
                <select className={selectStyle} required disabled={locked} value={direction} onChange={e => setDirection(e.target.value as Termination["direction"])}>
                  <option value="">Escolha uma opção</option>
                  {Object.entries(directions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              {hasValue && <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={labelStyle}>{refund ? "Total a estornar (R$)" : "Total a receber (R$)"}
                    <Input required className={inputStyle} inputMode="decimal" placeholder="0,00" value={amount} disabled={locked}
                      onChange={e => { setAmount(e.target.value); resetDivision(); }} />
                  </label>
                  <label className={labelStyle}>Forma de pagamento
                    <Input className={inputStyle} required list="termination-methods" maxLength={100} value={method} placeholder="Selecione ou digite" onChange={e => setMethod(e.target.value)} />
                    <datalist id="termination-methods">{["Pix","Boleto","Dinheiro","Cartão de crédito","Cartão de débito","Transferência bancária","Estorno no cartão","A definir"].map(item => <option key={item} value={item} />)}</datalist>
                  </label>
                  <label className={labelStyle}>Condição de pagamento
                    <select className={selectStyle} value={split ? "split" : "once"} disabled={locked}
                      onChange={e => { setSplit(e.target.value === "split"); resetDivision(); }}>
                      <option value="once">À vista</option>
                      <option value="split">Parcelado</option>
                    </select>
                  </label>
                  {split && <label className={labelStyle}>Quantidade de parcelas
                    <Input className={inputStyle} type="number" min="2" max="360" required value={count} disabled={locked}
                      onChange={e => { setCount(e.target.value); resetDivision(); }} />
                  </label>}
                </div>
                {locked && <p className="text-xs leading-5 text-[#66786d]">{posted
                  ? "Para corrigir o total ou o parcelamento, reabra as parcelas baixadas e salve primeiro."
                  : "Desmarque as baixas para ajustar o total ou o parcelamento."}</p>}
                {!!amount && !parts.length && <p className="text-sm text-[#995037]">Confira o valor e a divisão. Cada parcela deve ter pelo menos R$ 0,01.</p>}
              </>}
            </div>
            {!!parts.length && <div className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">{split ? "Parcelas" : refund ? "Estorno" : "Pagamento"}</h3>
                <p className="mt-1 text-xs leading-5 text-[#5c6e62]">{split && "O primeiro vencimento sugere os próximos meses. Ajuste cada valor e data se precisar. "}As datas são opcionais.</p>
              </div>
              {parts.map((p, i) => <div key={i} className={`grid items-end gap-3 rounded-2xl border p-3 sm:grid-cols-[1fr_1.25fr_0.95fr_1.25fr] ${p.paid ? "border-[#bce4cd] bg-[#f0faf4]" : "bg-white"}`}>
                <label className={labelStyle}>{split ? (i + 1) + "ª parcela (R$)" : "Valor (R$)"}
                  <Input className={inputStyle} inputMode="decimal" readOnly={!split || !!initial?.parts[i]?.paid} required value={p.value}
                    onChange={e => changePart(i,{value:e.target.value})} />
                </label>
                <label className={labelStyle}>Vencimento
                  <Input className={inputStyle} type="date" aria-label={`Vencimento da parcela ${i+1}`} value={p.due}
                    onChange={e => changePart(i, {due:e.target.value})} />
                </label>
                <label className="flex h-10 cursor-pointer items-center gap-2 text-sm font-medium">
                  <input type="checkbox" className="size-5 accent-[#167449]" aria-label={`Parcela ${i+1} ${refund ? "estornada" : "paga"}`} checked={p.paid}
                    onChange={e => changePart(i,{paid:e.target.checked})} />
                  {refund ? "Estornado" : "Pago"}
                </label>
                {p.paid && <label className={labelStyle}>{refund ? "Estornado em" : "Pago em"}
                  <Input className={inputStyle} type="date" max={today} value={p.paidOn} onChange={e => changePart(i,{paidOn:e.target.value})} />
                </label>}
              </div>)}
              {sum !== total && <p role="alert" className="text-sm text-[#9b4037]">A soma das parcelas é {money(sum)}. Ajuste para {money(total)}.</p>}
              {undo && <label className="flex items-start gap-2 rounded-xl bg-[#fff4df] p-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={confirmedUndo} onChange={e => setConfirmedUndo(e.target.checked)} />
                Confirmo que quero reabrir as parcelas desmarcadas.
              </label>}
            </div>}
          </fieldset>
        </div>
        <div className="shrink-0 space-y-3 border-t bg-white px-3 py-3 sm:px-5 sm:py-4">
          {error && <p role="alert" className="text-sm text-[#9b4037]">{error}</p>}
          {conflict ? <Button type="button" onClick={onReload}>Atualizar lista</Button> : discard ?
            <div className="flex flex-wrap items-center justify-end gap-2"><p className="mr-auto text-sm">Descartar as alterações?</p>
              <Button type="button" variant="outline" onClick={() => setDiscard(false)}>Continuar editando</Button>
              <Button type="button" variant="destructive" onClick={onClose}>Descartar</Button>
            </div> :
            <div className="flex flex-wrap items-center justify-end gap-2">
              {parts.length > 0 && <div className="mr-auto w-full text-sm sm:w-auto" aria-live="polite">
                <p>{parts.length === 1 ? (refund ? "Estornado" : "Pago") : `${paidCount} de ${parts.length} ${refund ? "estornadas" : "pagas"}`} · {money(paidTotal)}</p>
                <strong>Saldo de {money(total - paidTotal)}</strong>
              </div>}
              <Button type="button" variant="outline" className="rounded-xl max-sm:px-2" onClick={close} disabled={busy}>Cancelar</Button>
              <Button type="submit" className="rounded-xl max-sm:px-2" disabled={busy}>
                {busy ? <LoaderCircle className="animate-spin" /> : <Check className="max-sm:hidden" />}{busy ? "Salvando…" : initial ? "Salvar alterações" : "Salvar distrato"}
              </Button>
            </div>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
