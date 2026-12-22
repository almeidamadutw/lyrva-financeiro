import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { liveReminderBackends, reminderRpc } from "../whatsapp-payment-reminders/live-backends.ts";
import { reminderDate, type ReminderCandidate } from "../whatsapp-payment-reminders/workflow.ts";
import { parseDailyReminderRequest, runDailyReminders } from "./workflow.ts";

const json = (payload: unknown, status = 200) => Response.json(payload, {
  status, headers: { "Cache-Control": "no-store" },
});

Deno.serve(async request => {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const nonce = request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  if (!nonce) return json({ error: "unauthorized" }, 401);

  let body: unknown;
  try {
    const reader = request.body?.getReader();
    if (!reader) return json({ error: "invalid_request" }, 400);
    const bytes = new Uint8Array(1024);
    let length = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value.length + length > bytes.length) {
        void reader.cancel().catch(() => undefined);
        return json({ error: "invalid_request" }, 413);
      }
      bytes.set(chunk.value, length);
      length += chunk.value.length;
    }
    body = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
  } catch {
    return json({ error: "invalid_request" }, 400);
  }
  const input = parseDailyReminderRequest(body);
  if (!input) return json({ error: "invalid_request" }, 400);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRole) return json({ error: "unavailable" }, 503);
  const admin = createClient(url, serviceRole, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (address, init) => {
      const timeout = AbortSignal.timeout(12000);
      return fetch(address, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
    } },
  });
  const rpc = reminderRpc(admin);

  try {
    const authorized = await rpc("consume_payment_reminder_daily_token", {
      p_token: nonce, p_unit_code: input.unit, p_mode: input.mode, p_task_id: input.taskId,
    });
    if (authorized !== true) return json({ error: "unauthorized" }, 401);

    const { data: unit, error: unitError } = await admin.from("units").select("id").eq("code", input.unit)
      .eq("is_active", true).maybeSingle();
    if (unitError || !unit) return json({ error: "unit_unavailable" }, 503);

    const day = reminderDate();
    const scope = { p_unit_code: input.unit, p_day: day };
    const runId = crypto.randomUUID();
    const run = { ...scope, p_run_id: runId };
    const report = await runDailyReminders(input, day, {
      ...liveReminderBackends(admin, rpc, input.unit, unit.id, "daily"),
      list: async () => {
        const candidates = input.mode === "simulate"
          ? await rpc("get_payment_reminder_daily_preview", { ...scope, p_task_id: input.taskId })
          : await rpc("claim_payment_reminder_daily_batch", run);
        if (!Array.isArray(candidates)) throw new Error("daily_batch_unavailable");
        return candidates as ReminderCandidate[];
      },
      reserve: async (candidate, recipient, requestId, channel) => await rpc("reserve_verified_reminder_daily_dispatch", {
        ...run, p_task_id: candidate.task_id, p_request_id: requestId,
        p_waba_id: channel.wabaId, p_phone_number_id: channel.phoneNumberId,
        p_payer_phone: recipient.phone, p_payer_first_name: recipient.firstName,
        p_payer_phone_source: recipient.phoneSource ?? "clinicorp_patient",
        p_approval_id: recipient.approvalId ?? null,
      }) === true,
      recordCheck: async (taskId, outcome, reason) => await rpc("record_payment_reminder_daily_check", {
        ...run, p_task_id: taskId, p_outcome: outcome, p_reason: reason,
      }) === true,
      now: Date.now,
      requestId: () => crypto.randomUUID(),
    });
    const output = { unit: input.unit, mode: input.mode, day, ...report };
    console.info("payment_reminder_daily", JSON.stringify(output));
    return json(output, report.status === "invalid_batch" ? 502 : 200);
  } catch {
    console.error("payment_reminder_daily_unavailable", input.unit, input.mode);
    return json({ error: "worker_operation_unavailable" }, 502);
  }
});
