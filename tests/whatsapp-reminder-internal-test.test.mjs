import assert from "node:assert/strict";
import { test } from "node:test";
import { internalRecipient, reminderTestPayload, submitReminderTest } from "../supabase/functions/whatsapp-reminder-internal-test/provider.ts";

const credentials = { phone_number_id: "123456", template_name: "lembrete_boleto", template_language: "pt_BR" };
const recipient = "5515999991234";
const requestId = "647082c8-1754-457e-ae8a-f87ec2866bdf";

test("o teste usa a imagem e apenas o nome fictício no modelo aprovado", () => {
  const payload = reminderTestPayload(credentials, recipient, requestId, "456789");
  assert.deepEqual(payload.template.components, [
    { type: "header", parameters: [{ type: "image", image: { id: "456789" } }] },
    { type: "body", parameters: [{ type: "text", text: "Equipe" }] },
  ]);
  assert.equal(payload.biz_opaque_callback_data, requestId);
  assert.equal(payload.template.name, "lembrete_boleto");
  assert.equal(payload.to, recipient);
});

test("o teste recusa o próprio número ou um vínculo comercial inválido", () => {
  assert.equal(internalRecipient("+55 (15) 99999-1234", "+55 (15) 98888-0000"), recipient);
  assert.equal(internalRecipient("+55 (15) 99999-1234", recipient), null);
  assert.equal(internalRecipient("0055", recipient), null);
  assert.equal(internalRecipient(recipient, null), null);
});

test("aceite, erro explícito e timeout têm estados distintos sem repetição de envio", async () => {
  const send = request => submitReminderTest(credentials, "test-token", recipient, requestId, "456789", request);
  assert.deepEqual(await send(async () => Response.json({ messages: [{ id: "wamid.testABC" }] })), {
    status: "accepted", messageId: "wamid.testABC",
  });
  assert.deepEqual(await send(async () => Response.json({ error: { code: 131026 } }, { status: 400 })), {
    status: "failed", errorCode: "meta_131026",
  });
  let requests = 0;
  const unconfirmed = await send(async () => { requests++; throw new Error("timeout"); });
  assert.equal(requests, 1);
  assert.deepEqual(unconfirmed, { status: "unconfirmed", errorCode: "submission_unconfirmed" });
});
