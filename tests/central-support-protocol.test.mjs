import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { authorize } from "../supabase/functions/central-support-admin/protocol.ts";

const key = "segredo-ficticio-que-so-existe-no-teste";
const now = Date.parse("2026-12-02T12:15:00.000Z");
const draft = {
  system: "lyrva",
  unit: "salto",
  action: "account.update",
  actorId: "a0000000-0000-4000-8000-000000000001",
  ticketId: "a0000000-0000-4000-8000-000000000002",
  operationId: "a0000000-0000-4000-8000-000000000003",
  data: { name: "Nome fictício com acento" },
};

function signed(body, { age = 0, override = body, secret = key } = {}) {
  const timestamp = String(Math.floor(now / 1000) - age);
  const signature = createHmac("sha256", secret).update(timestamp + "." + JSON.stringify(body)).digest("hex");
  return new Request("https://lyvra.example.test/functions/v1/central-support-admin", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-ceo-support-timestamp": timestamp,
      "x-ceo-support-signature": signature,
    },
    body: JSON.stringify(override),
  });
}

const denied = (request, status) => assert.rejects(authorize(request, key, now), { status });

test("aceita a assinatura da Central sobre o conteúdo original, inclusive Unicode", async () => {
  const { system: _system, ...expected } = draft;
  assert.deepEqual(await authorize(signed(draft), key, now), expected);
});

test("bloqueia assinatura expirada, corpo alterado e outra chave", async () => {
  await denied(signed(draft, { age: 61 }), 401);
  await denied(signed(draft, { age: -61 }), 401);
  await denied(signed(draft, { override: { ...draft, unit: "sorocaba" } }), 401);
  await denied(signed(draft, { secret: "outra-chave-de-teste-para-um-conector" }), 401);
});

test("confere sistema, unidade, operação e chamado em uma mutação", async () => {
  await denied(signed({ ...draft, system: "avera" }), 400);
  await denied(signed({ ...draft, unit: "outra" }), 400);
  await denied(signed({ ...draft, action: "users.delete" }), 400);
  await denied(signed({ ...draft, operationId: "" }), 400);
  await denied(signed({ ...draft, ticketId: null }), 403);
  const result = await authorize(signed({ ...draft, action: "accounts.list", ticketId: null }), key, now);
  assert.equal(result.ticketId, null);
});

test("limita a leitura do corpo antes de processar a solicitação", async () => {
  await denied(signed({ ...draft, data: { name: "x".repeat(40_000) } }), 413);
});
