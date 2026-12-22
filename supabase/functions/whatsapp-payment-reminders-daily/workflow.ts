import { sourcePostingDay } from "../clinicorp-financial-sync/source-response.mjs";
import type { ReminderCandidate, ReminderUnit } from "../whatsapp-payment-reminders/workflow.ts";

export type DailyReminderRequest = {
  unit: ReminderUnit;
  mode: "send" | "simulate";
  taskId: number | null;
};

type Recipient = { firstName: string; phone: string; phoneSource?: "clinicorp_boleto"; approvalId?: string };
type Verified = Recipient | { reason: string };
type Attempt = { status: "accepted" | "rejected" | "unconfirmed"; messageId?: string; errorCode?: string };
type Channel = { wabaId: string; phoneNumberId: string; send(recipient: Recipient, requestId: string): Promise<Attempt> };
type CheckOutcome = "excluded" | "retry";

type Dependencies = {
  list(): Promise<ReminderCandidate[]>;
  verify(candidates: ReminderCandidate[]): Promise<Map<number, Verified>>;
  prepareChannel(): Promise<Channel>;
  reserve(candidate: ReminderCandidate, recipient: Recipient, requestId: string, channel: Channel): Promise<boolean>;
  save(requestId: string, attempt: Attempt): Promise<string | null>;
  recordCheck(taskId: number, outcome: CheckOutcome, reason: string): Promise<boolean>;
  now(): number;
  requestId(): string;
};

const MAX_BATCH = 12;
const MAX_SOURCE_AGE_MS = 60_000;
const DEFINITIVE_EXCLUSIONS = new Set([
  "clinicorp_paid", "clinicorp_cancelled", "clinicorp_not_boleto", "clinicorp_reminder_excluded",
]);

export function parseDailyReminderRequest(value: unknown): DailyReminderRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some(key => !["mode", "unit_code", "task_id"].includes(key))) return null;
  const { mode, unit_code: unit, task_id: taskId } = body;
  if (unit !== "sorocaba" && unit !== "salto_de_pirapora") return null;
  if (mode !== "simulate" && mode !== "send") return null;
  if (taskId !== undefined && (mode !== "simulate" || typeof taskId !== "number" ||
    !Number.isSafeInteger(taskId) || taskId <= 0)) return null;
  return { unit, mode, taskId: taskId ?? null };
}

export async function runDailyReminders(input: DailyReminderRequest, day: string, deps: Dependencies) {
  const counts = new Map<string, number>();
  const add = (status: string) => counts.set(status, (counts.get(status) ?? 0) + 1);
  const partition = await deps.list();
  const report = (status: string) => ({ status, checked: partition.length, counts: Object.fromEntries(counts) });
  if (!partition.length) return report("no_candidates");

  const postingDay = sourcePostingDay(partition[0].post_date);
  if (!postingDay || partition.length > MAX_BATCH || partition.some(candidate =>
    candidate.due_date !== day || sourcePostingDay(candidate.post_date) !== postingDay ||
    (input.taskId !== null && candidate.task_id !== input.taskId))) {
    return report("invalid_batch");
  }

  const preview = input.mode === "simulate";
  const checkedAt = deps.now();
  const verified = await deps.verify(partition).catch(() => new Map<number, Verified>());
  const deferredChecks: { taskId: number; outcome: CheckOutcome; reason: string }[] = [];
  const skip = (taskId: number, status: string, outcome: CheckOutcome = "retry") => {
    add(status);
    if (!preview) deferredChecks.push({ taskId, outcome, reason: status });
  };

  let channel: Channel | undefined;
  let outage: string | undefined;
  for (const candidate of partition) {
    const result = verified.get(candidate.task_id);
    if (!result || "reason" in result) {
      const reason = result?.reason ?? "source_unavailable";
      skip(candidate.task_id, reason, DEFINITIVE_EXCLUSIONS.has(reason) ? "excluded" : "retry");
      continue;
    }
    if (result.phone !== candidate.payer_phone || result.firstName !== candidate.payer_first_name) {
      skip(candidate.task_id, "payer_changed");
      continue;
    }
    if (preview) {
      add("ready_preview");
      continue;
    }
    if (outage) {
      skip(candidate.task_id, outage);
      continue;
    }
    if (deps.now() - checkedAt >= MAX_SOURCE_AGE_MS) {
      skip(candidate.task_id, "source_check_expired");
      continue;
    }
    channel ??= await deps.prepareChannel().catch(() => undefined);
    if (!channel) {
      outage = "channel_unavailable";
      skip(candidate.task_id, outage);
      continue;
    }
    if (deps.now() - checkedAt >= MAX_SOURCE_AGE_MS) {
      skip(candidate.task_id, "source_check_expired");
      continue;
    }
    const requestId = deps.requestId();
    const reserved = await deps.reserve(candidate, result, requestId, channel).catch(() => null);
    if (reserved !== true) {
      skip(candidate.task_id, reserved === false ? "not_reserved" : "reservation_unconfirmed");
      continue;
    }
    if (deps.now() - checkedAt >= MAX_SOURCE_AGE_MS) {
      await deps.save(requestId, { status: "rejected" }).catch(() => null);
      add("source_check_expired_after_reservation");
      continue;
    }
    // A failed or ambiguous response cannot undo the durable claim. Later titles remain eligible for another run.
    const attempt = await channel.send(result, requestId)
      .catch(() => ({ status: "unconfirmed" as const, errorCode: "submission_unconfirmed" }));
    const saved = await deps.save(requestId, attempt).catch(() => null);
    add(saved ?? "unconfirmed");
    if (attempt.status !== "accepted" || saved === null) outage = "channel_deferred";
  }

  await Promise.all(deferredChecks.map(async ({ taskId, outcome, reason }) => {
    if (!await deps.recordCheck(taskId, outcome, reason).catch(() => false)) add("check_record_unavailable");
  }));
  return report("complete");
}
