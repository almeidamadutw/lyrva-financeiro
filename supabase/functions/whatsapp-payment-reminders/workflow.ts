export type ReminderUnit = "sorocaba" | "salto_de_pirapora";
export type ReminderRequest = {
  unit: ReminderUnit;
  mode: "simulate" | "send";
  taskIds: number[];
  optInConfirmed: boolean;
};

export type ReminderCandidate = {
  task_id: number;
  installment_id: number;
  clinicorp_installment_id: string;
  clinicorp_patient_id: string;
  post_date: string | null;
  due_date: string;
  expected_amount: number | string;
  payer_first_name: string;
  payer_phone: string;
};

type Recipient = { firstName: string; phone: string };
type Verified = Recipient | { reason: string };
type Attempt = {
  status: "accepted" | "rejected" | "unconfirmed";
  messageId?: string;
  errorCode?: string;
};

type Channel = {
  wabaId: string;
  phoneNumberId: string;
  send(recipient: Recipient, requestId: string): Promise<Attempt>;
};

type Dependencies = {
  list(): Promise<ReminderCandidate[]>;
  verify(candidates: ReminderCandidate[]): Promise<Map<number, Verified>>;
  prepareChannel(): Promise<Channel>;
  reserve(candidate: ReminderCandidate, recipient: Recipient, requestId: string, channel: Channel): Promise<boolean>;
  save(requestId: string, attempt: Attempt): Promise<string | null>;
  now(): number;
  requestId(): string;
};

const MAX_PILOT = 5;
const MAX_SIMULATION_SELECTION = 100;
const FRESH_RECHECK_MS = 60_000;
const SP_DATE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

export function reminderDate(date = new Date()) {
  const values = Object.fromEntries(SP_DATE.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function parseReminderRequest(value: unknown): ReminderRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const mode = body.mode ?? "simulate";
  const unit = body.unit_code;
  const ids = body.task_ids ?? [];
  if (mode !== "simulate" && mode !== "send") return null;
  if (unit !== "sorocaba" && unit !== "salto_de_pirapora") return null;
  if (!Array.isArray(ids) || ids.length > MAX_SIMULATION_SELECTION ||
    !ids.every(id => Number.isSafeInteger(id) && id > 0) || new Set(ids).size !== ids.length) return null;
  const optInConfirmed = body.opt_in_confirmed === true;
  if (mode === "send" && (!optInConfirmed || !ids.length || ids.length > MAX_PILOT)) return null;
  return { unit, mode, taskIds: ids, optInConfirmed };
}

export async function runPaymentReminder(
  input: ReminderRequest, sendEnabled: boolean, dependencies: Dependencies,
) {
  if (input.mode === "send" && (!sendEnabled || !input.optInConfirmed ||
    !input.taskIds.length || input.taskIds.length > MAX_PILOT)) {
    return { mode: input.mode, status: "send_disabled", eligible: 0, rows: [] as { taskId: number; status: string }[] };
  }

  const candidates = await dependencies.list();
  const selected = new Set(input.taskIds);
  const matching = candidates.filter(candidate => !selected.size || selected.has(candidate.task_id));
  const found = new Set(matching.map(candidate => candidate.task_id));
  const rows: { taskId: number; status: string }[] = input.taskIds
    .filter(taskId => !found.has(taskId)).map(taskId => ({ taskId, status: "not_eligible" }));
  if (!matching.length) return { mode: input.mode, status: "complete", eligible: 0, rows };

  const recheckStarted = dependencies.now();
  const verified = await dependencies.verify(matching);
  let channel: Channel | null = null;
  let eligible = 0;

  for (const candidate of matching) {
    const result = verified.get(candidate.task_id);
    if (!result || "reason" in result) {
      rows.push({ taskId: candidate.task_id, status: result?.reason ?? "source_unavailable" });
      continue;
    }
    if (result.phone !== candidate.payer_phone || result.firstName !== candidate.payer_first_name) {
      rows.push({ taskId: candidate.task_id, status: "payer_changed" });
      continue;
    }
    eligible++;
    if (input.mode === "simulate") {
      rows.push({ taskId: candidate.task_id, status: "ready_preview" });
      continue;
    }

    channel ??= await dependencies.prepareChannel();
    if (dependencies.now() - recheckStarted > FRESH_RECHECK_MS) {
      rows.push({ taskId: candidate.task_id, status: "source_check_expired" });
      continue;
    }
    const requestId = dependencies.requestId();
    const reserved = await dependencies.reserve(candidate, result, requestId, channel).catch(() => null);
    if (reserved !== true) {
      rows.push({ taskId: candidate.task_id, status: reserved === false ? "not_reserved" : "reservation_unconfirmed" });
      continue;
    }
    // A timeout after Meta received the request is ambiguous. The unique claim stays reserved.
    const attempt: Attempt = await channel.send(result, requestId)
      .catch(() => ({ status: "unconfirmed" as const, errorCode: "submission_unconfirmed" }));
    const saved = await dependencies.save(requestId, attempt).catch(() => null);
    rows.push({ taskId: candidate.task_id, status: saved ?? "unconfirmed" });
  }
  return { mode: input.mode, status: "complete", eligible, rows };
}
