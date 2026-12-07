import assert from "node:assert/strict";
import test from "node:test";
import { parseDailyReminderRequest, runDailyReminders } from "../supabase/functions/whatsapp-payment-reminders-daily/workflow.ts";

const day = "2026-12-08";
const input = { unit: "sorocaba", mode: "send", taskId: null };
const recipient = { firstName: "Maria", phone: "5511988880000" };
const title = task_id => ({
  task_id, installment_id: task_id + 100, clinicorp_installment_id: String(task_id), clinicorp_patient_id: "200",
  post_date: "2026-06-06T11:00:00Z", due_date: day, expected_amount: "100.00",
  payer_first_name: recipient.firstName, payer_phone: recipient.phone,
});

test("daily authorization accepts only a scoped, explicit operation", () => {
  assert.deepEqual(parseDailyReminderRequest({ unit_code: "sorocaba", mode: "send" }), input);
  assert.deepEqual(parseDailyReminderRequest({ unit_code: "sorocaba", mode: "simulate", task_id: 1 }), {
    ...input, mode: "simulate", taskId: 1,
  });
  for (const invalid of [
    { unit_code: "sorocaba" }, { unit_code: "unknown", mode: "send" },
    { unit_code: "sorocaba", mode: "send", task_id: 1 },
    { unit_code: "sorocaba", mode: "send", task_ids: [] },
    { unit_code: "sorocaba", mode: "send", day },
    { unit_code: "sorocaba", mode: "simulate", task_id: -1 },
  ]) assert.equal(parseDailyReminderRequest(invalid), null);
});

test("a daily preview performs the live Clinicorp check without touching Meta or the queue", async () => {
  const absent = () => assert.fail("Preview cannot modify the queue or call Meta");
  const report = await runDailyReminders({ ...input, mode: "simulate", taskId: 1 }, day, {
    list: async () => [title(1)],
    verify: async titles => {
      assert.deepEqual(titles, [title(1)]);
      return new Map([[1, recipient]]);
    },
    now: () => 0, prepareChannel: absent, reserve: absent, save: absent, recordCheck: absent,
  });
  assert.deepEqual(report, { status: "complete", checked: 1, counts: { ready_preview: 1 } });
});

test("rejects a batch spanning posting days, a later due date or a different preview task", async () => {
  for (const candidates of [
    [title(1), { ...title(2), post_date: "2026-06-07" }],
    [{ ...title(1), due_date: "2026-12-09" }], [title(2)],
  ]) {
    const report = await runDailyReminders({ ...input, mode: "simulate", taskId: 1 }, day, {
      list: async () => candidates,
      verify: () => assert.fail("Malformed batch cannot query Clinicorp"),
    });
    assert.equal(report.status, "invalid_batch");
  }
});

test("records marked titles and defers Clinicorp rate limits or a changed payer without sending", async () => {
  const records = [];
  const report = await runDailyReminders(input, day, {
    list: async () => [title(1), title(2), title(3), title(4)],
    verify: async () => new Map([
      [1, { reason: "clinicorp_reminder_excluded" }], [2, { reason: "clinicorp_rate_limited" }],
      [3, { reason: "clinicorp_paid" }], [4, { ...recipient, phone: "5511988880001" }],
    ]),
    now: () => 0,
    prepareChannel: () => assert.fail("Excluded batch cannot call Meta"),
    recordCheck: async (task, outcome, reason) => Boolean(records.push([task, outcome, reason])),
  });
  assert.deepEqual(records, [
    [1, "excluded", "clinicorp_reminder_excluded"], [2, "retry", "clinicorp_rate_limited"],
    [3, "excluded", "clinicorp_paid"], [4, "retry", "payer_changed"],
  ]);
  assert.deepEqual(report.counts, {
    clinicorp_reminder_excluded: 1, clinicorp_rate_limited: 1, clinicorp_paid: 1, payer_changed: 1,
  });
});

test("reserves before Meta and defers remaining titles if the delivery attempt is ambiguous", async () => {
  const events = [];
  const report = await runDailyReminders(input, day, {
    list: async () => [title(1), title(2)],
    verify: async () => new Map([[1, recipient], [2, recipient]]),
    now: () => 0, requestId: () => "request-1",
    prepareChannel: async () => ({ wabaId: "00001", phoneNumberId: "00002", send: async (_, request) => {
      events.push(["send", request]);
      throw new Error("No provider acknowledgement");
    } }),
    reserve: async (candidate, _, request) => Boolean(events.push(["reserve", candidate.task_id, request])),
    save: async (request, attempt) => { events.push(["save", request, attempt.status]); return attempt.status; },
    recordCheck: async (task, outcome) => Boolean(events.push(["check", task, outcome])),
  });
  assert.deepEqual(events, [
    ["reserve", 1, "request-1"], ["send", "request-1"], ["save", "request-1", "unconfirmed"], ["check", 2, "retry"],
  ]);
  assert.deepEqual(report.counts, { unconfirmed: 1, channel_deferred: 1 });
});

test("a slow reservation cannot send with a Clinicorp read more than one minute old", async () => {
  let now = 0;
  const saved = [];
  const report = await runDailyReminders(input, day, {
    list: async () => [title(1)], verify: async () => new Map([[1, recipient]]),
    now: () => now, requestId: () => "request-1",
    prepareChannel: async () => ({ wabaId: "00001", phoneNumberId: "00002", send: async () => {
      assert.fail("Expired verification cannot send");
    } }),
    reserve: async () => { now = 60_000; return true; },
    save: async (request, attempt) => { saved.push([request, attempt.status]); return attempt.status; },
  });
  assert.deepEqual(saved, [["request-1", "rejected"]]);
  assert.deepEqual(report.counts, { source_check_expired_after_reservation: 1 });
});
