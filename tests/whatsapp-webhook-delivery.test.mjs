import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { deliveryUpdate, metaAccountId, verifyMetaSignature } from "../supabase/functions/whatsapp-webhook/delivery.ts";

test("confere a assinatura da Meta sobre os bytes originais do corpo", async () => {
  const secret = "webhook-test-secret";
  const original = new TextEncoder().encode('{ "text": "Olá" }');
  const changed = new TextEncoder().encode('{"text":"Olá"}');
  const signature = `sha256=${createHmac("sha256", secret).update(original).digest("hex")}`;

  assert.equal(await verifyMetaSignature(secret, original.buffer, signature), true);
  assert.equal(await verifyMetaSignature(secret, changed.buffer, signature), false);
  assert.equal(await verifyMetaSignature("wrong-secret", original.buffer, signature), false);
  assert.equal(await verifyMetaSignature(secret, original.buffer, null), false);
  assert.equal(await verifyMetaSignature(secret, original.buffer, signature.slice(5)), false);
});

test("aceita estados do WhatsApp com identificadores e data de origem", () => {
  const receivedAt = "2026-12-01T20:00:00.000Z";
  const occurredAt = "2026-12-01T19:58:00.000Z";
  const id = "wamid.test_123==";
  const callback = "023fcfbf-8ffc-4e63-8ba1-41220dee3a35";
  const timestamp = String(Date.parse(occurredAt) / 1000);
  const original = { id, status: "failed", timestamp, biz_opaque_callback_data: callback, errors: [{ code: 131026 }] };

  assert.deepEqual(deliveryUpdate(original, receivedAt), {
    messageId: id, state: "failed", occurredAt, callbackId: callback, errorCode: "131026",
  });
  assert.equal(deliveryUpdate({ ...original, id: "unrelated" }, receivedAt), null);
  assert.equal(deliveryUpdate({ ...original, status: "played" }, receivedAt), null);
  assert.equal(deliveryUpdate({ ...original, biz_opaque_callback_data: "unrelated" }, receivedAt).callbackId, null);
  assert.equal(deliveryUpdate({ ...original, timestamp: "99999999999" }, receivedAt).occurredAt, receivedAt);
  assert.equal(deliveryUpdate({ ...original, status: "delivered" }, receivedAt).errorCode, null);
  assert.equal(metaAccountId("123456789"), "123456789");
  assert.equal(metaAccountId("wamid.test"), null);
});
