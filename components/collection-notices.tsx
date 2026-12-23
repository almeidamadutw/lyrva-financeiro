"use client";

import { useRef, useState, type FormEvent } from "react";
import { ChevronDown, LoaderCircle, Mail } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { digitalChannels, noticeControls, noticeLabels, type CollectionNotice } from "@/lib/collection-notices";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type Props = {
  caseId: number;
  events: CollectionNotice[];
  verified: boolean;
  protested: boolean;
  onSaved: () => void;
  onStale: () => void;
};
const channels = {
  whatsapp_sorocaba: "WhatsApp Sorocaba",
  whatsapp_salto: "WhatsApp Salto",
  email: "E-mail",
  physical: "Carta física",
};
const outcomes = {
  ar_pending: "Na fila de AR",
  sent: "Envio registrado",
  unreachable: "Bloqueado ou indisponível",
  no_reply: "Sem retorno",
  seen: "Visualizado",
  replied: "Paciente respondeu",
  protest_pending: "Na fila de protesto",
  protest_sent: "Enviado para protesto",
  protested: "Protestado",
};
const actions = {
  ...outcomes,
  ar_pending: "Colocar na fila de AR",
  sent: "Registrar envio",
  protest_pending: "Colocar este boleto na fila de protesto",
  protest_sent: "Registrar envio para protesto",
  protested: "Registrar protesto confirmado",
};
const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
});

function instructions({ latest, missing, replied, seen, protest, status }: ReturnType<typeof noticeControls>) {
  if (replied) {
    if (status === "protest_sent" || status === "protested") return "O paciente respondeu. Confira o andamento do protesto com a equipe.";
    if (protest === "protest_pending") return "O paciente respondeu. A fila de protesto deste boleto está pausada.";
    return "O paciente respondeu. Novos envios de AR e encaminhamentos para protesto estão bloqueados.";
  }
  if (status === "protested") return "Protesto registrado para este boleto.";
  if (status === "protest_sent") return "Registre o protesto somente após receber a confirmação.";
  if (status === "protest_pending") return "Este boleto está na fila. Registre o envio após o encaminhamento ao cartório.";
  if (latest.physical === "no_reply") return "Carta física sem retorno. Este boleto pode entrar na fila de protesto.";
  if (seen) return "WhatsApp visualizado. A carta física está dispensada. Confira se o paciente respondeu antes de incluir o boleto na fila de protesto.";
  if (latest.physical === "sent") return "Carta física enviada. Registre a resposta ou confirme a falta de retorno.";
  if (missing.length) return "Para liberar a carta física, registre falta de retorno ou indisponibilidade em " +
    missing.map(channel => channels[channel]).join(", ") + ".";
  return "Carta física liberada. Registre o envio após a postagem.";
}

export function CollectionNotices({ caseId, events, verified, protested, onSaved, onStale }: Props) {
  const [choice, setChoice] = useState("");
  const [confirmedChoice, setConfirmedChoice] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState(0);
  const pending = useRef(false);
  const state = noticeControls(events, caseId, protested);
  // A revisão inclui também os protestos de outros boletos do paciente.
  const revision = events.at(-1)?.id ?? 0;
  const history = events.filter(e => e.channel || e.kind === "ar_pending" || e.case_id === caseId);
  const options = state.actions.map(({ kind, channel }) => ({
    kind, channel, key: [caseId, revision, kind, channel].join("-"),
    label: channel ? channels[channel] + " · " + actions[kind] : actions[kind],
  }));
  const selected = options.find(option => option.key === choice);
  const needsConfirmation = selected?.kind === "protest_pending";
  const unconfirmed = needsConfirmation && confirmedChoice !== selected.key;
  const refreshing = savedId > revision;
  const disabled = !verified || saving || refreshing;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending.current || disabled || unconfirmed || !selected) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc("record_collection_notice", {
        p_case_id: caseId, p_kind: selected.kind, p_channel: selected.channel,
        p_note: note.trim(), p_revision: revision,
      });
      if (error) {
        if (error.code === "40001" || error.code === "55000") {
          setChoice("");
          setConfirmedChoice("");
          setError(error.code === "40001"
            ? "O histórico mudou. Confira a atualização e selecione a etapa novamente."
            : "A conferência expirou. Aguarde a atualização do boleto e confira a etapa.");
          onStale();
          return;
        }
        if (error.code === "42501" || error.code === "22023") {
          setError(error.message);
          return;
        }
        throw error;
      }
      if (!Number.isSafeInteger(data) || data <= revision) throw new Error();
      setSavedId(data);
      setChoice("");
      setNote("");
      toast.success("Etapa registrada no histórico.");
      onSaved();
    } catch {
      setError("Não foi possível confirmar o registro. Atualize e confira o histórico antes de repetir.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <details className="group/ar rounded-2xl border border-[#dce6df] bg-[#f8faf8] p-4">
    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm text-[#264536]">
      <Mail className="size-4" /><strong>Carta de AR e protesto</strong>
      <span className="rounded-lg bg-[#e6f2eb] px-2 py-1 text-xs font-medium">{noticeLabels[state.status]}</span>
      <ChevronDown className="ml-auto size-4 group-open/ar:rotate-180" />
    </summary>
    <div className="mt-3 space-y-3 text-xs leading-5 text-[#52665b]">
      <p>O AR vale para o paciente nesta unidade. O protesto vale só para este boleto.
        O LYVRA registra as etapas sem enviar mensagens, cartas ou pedidos ao cartório.</p>
      <dl className="divide-y rounded-xl border bg-white px-3">
        {([...digitalChannels, "physical"] as const).map(channel => {
          const last = state.latest[channel];
          return <div key={channel} className="flex flex-wrap items-center justify-between gap-x-2 py-1.5">
            <dt className="font-medium text-[#243c30]">{channels[channel]}</dt>
            <dd>{last ? outcomes[last] : "Sem registro"}</dd>
          </div>;
        })}
      </dl>
      <p className="rounded-xl bg-[#eaf2ee] px-3 py-2 text-[#315a46]">{instructions(state)}</p>
      {!!options.length && <form className="space-y-2" onSubmit={save}>
        <label className="block font-medium">Etapa a registrar
          <select value={selected?.key ?? ""} onChange={event => { setChoice(event.target.value); setConfirmedChoice(""); setError(""); }}
            className="mt-1 h-10 w-full min-w-0 truncate rounded-xl border bg-white px-2 text-sm font-normal"
            disabled={disabled} required>
            <option value="">Selecione o canal ou a etapa</option>
            {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select>
        </label>
        {selected && <label className="block font-medium">Observação (opcional)
          <Textarea rows={2} className="mt-1 min-h-14 rounded-xl bg-white font-normal" maxLength={1000}
            value={note} disabled={saving} onChange={event => setNote(event.target.value)} />
        </label>}
        {needsConfirmation && <label className="flex cursor-pointer items-start gap-2 rounded-xl bg-[#fff5df] p-3 text-[#764f19]">
          <input type="checkbox" required className="mt-0.5 size-4 shrink-0 accent-[#137044]"
            disabled={disabled} checked={!unconfirmed}
            onChange={event => setConfirmedChoice(event.target.checked ? selected.key : "")} />
          Conferi que o paciente não respondeu
        </label>}
        {(!verified || refreshing) && <p role="status">{refreshing ? "Registro salvo. Atualizando histórico…" : "Aguarde a conferência do boleto para registrar."}</p>}
        {selected && <Button type="submit" size="sm" className="w-full rounded-xl" disabled={disabled || unconfirmed}>
          {saving && <LoaderCircle className="animate-spin" />}Salvar registro
        </Button>}
      </form>}
      {error && <p role="alert" className="text-[#9b4d3e]">{error}</p>}
      {!!history.length && <div>
        <h4 className="font-semibold text-[#243c30]">Histórico de AR e protesto</h4>
        <ol className="max-h-44 divide-y overflow-y-auto">
          {history.reverse().map(event => <li key={event.id} className="break-words py-2">
            <p className="font-medium text-[#243c30]">{event.channel && channels[event.channel] + " · "}{outcomes[event.kind]}</p>
            <time dateTime={event.occurred_at}>{dateTime.format(new Date(event.occurred_at))}</time> · {event.author || "Equipe"}
            {event.note && <p className="whitespace-pre-wrap">{event.note}</p>}
          </li>)}
        </ol>
      </div>}
    </div>
  </details>;
}
