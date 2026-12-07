import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReminderRequest, reminderDate, runPaymentReminder } from "../supabase/functions/whatsapp-payment-reminders/workflow.ts";
import { submitReminder } from "../supabase/functions/whatsapp-reminder-internal-test/provider.ts";

const unit = "sorocaba";
const day = "2026-12-07";
const phone = "5515999991234";
const candidate = task_id => ({
  task_id, installment_id: task_id + 10, clinicorp_installment_id: String(task_id),
  clinicorp_patient_id: "test", post_date: day, due_date: day, expected_amount: 100,
  payer_first_name: "Ana", payer_phone: phone,
});
const recipient = { firstName: "Ana", phone };
const pilot = { unit, mode: "send", taskIds: [1], optInConfirmed: true };
const requestId = "647082c8-1754-457e-ae8a-f87ec2866bdf";

test("lembrete usa a data local e o envio exige títulos escolhidos e autorização confirmada", () => {
  assert.equal(reminderDate(new Date(day + "T02:59:59Z")), "2026-12-06");
  assert.equal(reminderDate(new Date(day + "T03:00:00Z")), day);
  assert.deepEqual(parseReminderRequest({ unit_code: unit }), {
    unit, mode: "simulate", taskIds: [], optInConfirmed: false,
  });
  assert.equal(parseReminderRequest({ unit_code: unit, mode: "send", task_ids: [1] }), null);
  assert.equal(parseReminderRequest({ unit_code: unit, mode: "send", task_ids: [1, 2], opt_in_confirmed: true }), null);
  assert.equal(parseReminderRequest({ unit_code: unit, mode: "send", task_ids: [1, 1], opt_in_confirmed: true }), null);
  assert.deepEqual(parseReminderRequest({ unit_code: unit, mode: "send", task_ids: [1], opt_in_confirmed: true }), pilot);
});

test("envio exige o boleto autorizado e simulação só lê os boletos", async () => {
  assert.equal((await runPaymentReminder(pilot, null, {})).status, "send_disabled");
  assert.equal((await runPaymentReminder(pilot, 2, {})).status, "send_disabled");
  const report = await runPaymentReminder({ ...pilot, mode: "simulate", taskIds: [1, 2, 3, 4] }, null, {
    list: async () => [candidate(1), candidate(2), candidate(3)],
    verify: async () => new Map([
      [1, recipient],
      [2, { reason: "clinicorp_paid" }],
      [3, { ...recipient, phone: "5515999991235" }],
    ]),
    now: () => 0,
  });
  assert.equal(report.eligible, 1);
  assert.deepEqual(report.rows, [
    { taskId: 4, status: "not_eligible" }, { taskId: 1, status: "ready_preview" },
    { taskId: 2, status: "clinicorp_paid" }, { taskId: 3, status: "payer_changed" },
  ]);
});

test("reserva antes da Meta e não repete tentativa incerta", async () => {
  const calls = [];
  let reserved = false;
  const deps = {
    list: async () => [candidate(1)],
    verify: async () => new Map([[1, recipient]]),
    prepareChannel: async () => ({
      wabaId: "123456", phoneNumberId: "123456",
      send: async () => { calls.push("send"); throw new Error("timeout"); },
    }),
    reserve: async () => {
      calls.push("reserve");
      if (reserved) return false;
      reserved = true;
      return true;
    },
    save: async (_id, attempt) => { calls.push(attempt.status); return attempt.status; },
    now: () => 0,
    requestId: () => requestId,
  };
  assert.equal((await runPaymentReminder(pilot, 1, deps)).rows[0].status, "unconfirmed");
  assert.equal((await runPaymentReminder(pilot, 1, deps)).rows[0].status, "not_reserved");
  assert.deepEqual(calls, ["reserve", "send", "unconfirmed", "reserve"]);
});

test("verificação antiga ou falha ao reservar impede a tentativa", async () => {
  let sendCalls = 0;
  const deps = {
    list: async () => [candidate(1)],
    verify: async () => new Map([[1, recipient]]),
    prepareChannel: async () => ({
      wabaId: "123456", phoneNumberId: "123456",
      send: async () => { sendCalls++; return { status: "accepted" }; },
    }),
    reserve: async () => { throw new Error("database timeout"); },
    now: () => 0,
    requestId: () => requestId,
  };
  assert.equal((await runPaymentReminder(pilot, 1, deps)).rows[0].status, "reservation_unconfirmed");
  let clock = 0;
  assert.equal((await runPaymentReminder(pilot, 1, { ...deps, now: () => (clock += 60_001) })).rows[0].status,
    "source_check_expired");
  assert.equal(sendCalls, 0);
});

test("envio usa só o primeiro nome do responsável e guarda aceite separado da entrega", async () => {
  const creds = { phone_number_id: "123456", template_name: "lembrete_boleto", template_language: "pt_BR" };
  const result = await submitReminder(creds, "mock", phone, requestId, "123456", "Ana", async (_url, init) => {
    const payload = JSON.parse(init.body);
    assert.equal(payload.to, phone);
    assert.equal(payload.biz_opaque_callback_data, requestId);
    assert.deepEqual(payload.template.components[1].parameters, [{ type: "text", text: "Ana" }]);
    return Response.json({ messages: [{ id: "wamid.testABC" }] });
  });
  assert.deepEqual(result, { status: "accepted", messageId: "wamid.testABC" });
});
