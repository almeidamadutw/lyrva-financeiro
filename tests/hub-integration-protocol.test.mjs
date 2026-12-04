import assert from "node:assert/strict";
import test from "node:test";
import { nativeUnit, parseRequest } from "../supabase/functions/hub-integrations/protocol.mjs";

const actor = { id: "c4d2dfd1-e726-4b79-b274-a72e63308e01", subject: "a13f64f3-105d-44cc-98ae-127fe03e4c9c", units: ["sorocaba", "salto", "mentoria", "outra"] };
const operation = (action, input, units = actor.units) => ({ system: "lyvra", action, input, actor: { ...actor, units } });

test("limits the LYVRA bridge to mapped units granted by the Central", () => {
  const status = parseRequest(operation("status", {}, ["mentoria", "salto"]));
  assert.deepEqual(status.units, ["salto"]);
  assert.equal(nativeUnit(status.units[0]), "salto_de_pirapora");
  assert.equal(parseRequest(operation("status", {}, ["mentoria"])).status, 403);
  assert.equal(parseRequest(operation("clinicorp-validate", {unit: "sorocaba"}, ["salto"])).status, 403);
  assert.equal(parseRequest(operation("clinicorp-validate", {unit: "salto_de_pirapora"})).status, 400);
  assert.equal(parseRequest({...operation("status", {}), actor: {...actor, subject: "unknown"}}).status, 403);
});

test("rejects unsupported actions and caller-selected technical fields", () => {
  assert.equal(parseRequest(operation("constructor", {})).status, 400);
  assert.equal(parseRequest(operation("clinicorp-sync", {unit: "sorocaba", from: "1900-01-01", to: "2099-12-31"})).status, 400);
  assert.equal(parseRequest(operation("clinicorp-validate", {unit: "sorocaba", businessId: "arbitrary"})).status, 400);
});

test("accepts only coexistence and restricts the internal reminder to both units", () => {
  const unit = "sorocaba";
  const code = "meta-code-12345678";
  const session = {event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", waba_id: "12345678901"};
  assert.equal(parseRequest(operation("whatsapp-connect", {unit, code, session})).action, "whatsapp-connect");
  assert.equal(parseRequest(operation("whatsapp-connect", {unit, code, session: {...session, event: "FINISH"}})).status, 400);
  assert.equal(parseRequest(operation("whatsapp-test-status", {unit}, [unit])).status, 403);
  assert.equal(parseRequest(operation("whatsapp-test-send", {unit, requestId: actor.id})).action, "whatsapp-test-send");
  assert.equal(parseRequest(operation("whatsapp-test-send", {unit, requestId: actor.id, phone: "5551234567"})).status, 400);
});
