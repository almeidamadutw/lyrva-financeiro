export const noticeLabels = {
  ar_pending: "Enviar carta de AR",
  ar_sent: "Carta de AR enviada",
  protest_pending: "Enviar para protesto",
  protest_sent: "Enviado para protesto",
  protested: "Protestado",
  replied: "Paciente respondeu",
  none: "Sem registro",
};

export type NoticeStatus = keyof typeof noticeLabels;
export const digitalChannels = ["whatsapp_sorocaba", "whatsapp_salto", "email"] as const;
type Channel = (typeof digitalChannels)[number] | "physical";
type Contact = "sent" | "unreachable" | "no_reply" | "seen" | "replied";
type Protest = "protest_pending" | "protest_sent" | "protested";
export type CollectionNotice = {
  id: number;
  unit_id: number;
  patient_id: number;
  case_id: number;
  kind: "ar_pending" | Contact | Protest;
  channel: Channel | null;
  note: string;
  author: string;
  occurred_at: string;
};

// Os eventos chegam em ordem crescente de id, já limitados ao paciente e à unidade.
// A carta acompanha o paciente. O encaminhamento para protesto acompanha só um título.
function readNotices(events: CollectionNotice[], caseId: number) {
  const latest: Partial<Record<Channel, Contact>> = {};
  let protest: Protest | undefined;
  let pending = false;
  for (const { kind, channel, case_id } of events) {
    if (kind === "ar_pending") pending = true;
    else if (kind === "protest_pending" || kind === "protest_sent" || kind === "protested") {
      if (case_id === caseId) protest = kind;
    } else if (channel) latest[channel] = kind;
  }
  const contacts = Object.values(latest);
  const replied = contacts.includes("replied");
  const seen = latest.whatsapp_sorocaba === "seen" || latest.whatsapp_salto === "seen";
  // Uma resposta pausa o que ainda está na fila, sem apagar um envio já registrado.
  let status: NoticeStatus = "none";
  if (protest === "protested" || protest === "protest_sent") status = protest;
  else if (replied) status = "replied";
  else if (protest) status = protest;
  else if (contacts.some(kind => kind !== "unreachable")) status = "ar_sent";
  else if (pending || contacts.length) status = "ar_pending";
  return { latest, status, replied, seen, protest };
}

export function noticeStatus(events: CollectionNotice[], caseId: number): NoticeStatus {
  return readNotices(events, caseId).status;
}

export function noticeControls(events: CollectionNotice[], caseId: number, protested: boolean) {
  const { latest, status, replied, seen, protest } = readNotices(events, caseId);
  const missing = digitalChannels.filter(channel =>
    latest[channel] !== "unreachable" && latest[channel] !== "no_reply");
  const actions: Pick<CollectionNotice, "kind" | "channel">[] = [];
  if (!events.length) actions.push({ kind: "ar_pending", channel: null });

  // Nunca inferir falta de resposta pelo tempo decorrido ou pela ausência de um registro.
  for (const channel of [...digitalChannels, "physical"] as const) {
    const last = latest[channel];
    if (!last && !replied && !seen) {
      if (channel !== "physical" || !missing.length) actions.push({ kind: "sent", channel });
      if (channel !== "physical") actions.push({ kind: "unreachable", channel });
    }
    if (last === "sent") actions.push({ kind: "no_reply", channel });
    if (channel.startsWith("whatsapp_") && (last === "sent" || last === "no_reply")) {
      actions.push({ kind: "seen", channel });
    }
    if (last === "sent" || last === "no_reply" || last === "seen") {
      actions.push({ kind: "replied", channel });
    }
  }

  const canQueue = seen || latest.physical === "no_reply";
  if (!protested && !replied && canQueue) {
    if (!protest) actions.push({ kind: "protest_pending", channel: null });
    if (protest === "protest_pending") actions.push({ kind: "protest_sent", channel: null });
    if (protest === "protest_sent") actions.push({ kind: "protested", channel: null });
  }
  return { status: protested ? "protested" as const : status, latest, missing, replied, seen, protest, actions };
}
