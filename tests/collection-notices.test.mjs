import assert from "node:assert/strict";
import test from "node:test";
import { digitalChannels, noticeControls, noticeStatus } from "../lib/collection-notices.ts";

const wa = "whatsapp_sorocaba";
const other = "whatsapp_salto";

function journey() {
  const events = [];
  const allows = (kind, channel = null, id = 10, protested = false) =>
    noticeControls(events, id, protested).actions.some(a => a.kind === kind && a.channel === channel);
  const record = (kind, channel = null, case_id = 10) => {
    assert.ok(allows(kind, channel, case_id), `Ação esperada: ${kind} / ${channel} / ${case_id}`);
    events.push({ id: events.length + 1, unit_id: 1, patient_id: 1, case_id, kind, channel,
      author: "Equipe", note: "", occurred_at: "2026-12-23T12:00:00Z" });
  };
  return { events, allows, record, status: (id = 10) => noticeStatus(events, id) };
}

test("O AR do paciente pode começar na fila ou diretamente em qualquer canal digital", () => {
  const { record, status, allows } = journey();
  assert.equal(status(), "none");
  for (const channel of digitalChannels) {
    assert.equal(allows("sent", channel), true);
    assert.equal(allows("unreachable", channel), true);
    for (const kind of ["seen", "no_reply", "replied"]) assert.equal(allows(kind, channel), false);
  }
  record("ar_pending");
  assert.equal(status(11), "ar_pending");
  assert.equal(allows("ar_pending", null, 11), false);
  record("unreachable", wa);
  assert.equal(status(), "ar_pending");
  assert.equal(allows("sent", wa), false);
  record("sent", "email", 11);
  assert.equal(status(), "ar_sent");
  for (const kind of ["sent", "seen", "unreachable"]) assert.equal(allows(kind, "email"), false);
});

test("Carta física exige falhas explícitas nos três canais, independentemente da ordem", () => {
  // As oito combinações de falha digital devem funcionar também com a última tentativa em outro boleto.
  for (let mask = 0; mask < 8; mask++) {
    const { record, allows, events } = journey();
    for (const [i, channel] of digitalChannels.entries()) {
      assert.equal(allows("sent", "physical"), false);
      if (mask & (1 << i)) record("unreachable", channel);
      else {
        record("sent", channel);
        assert.equal(allows("sent", "physical"), false);
        record("no_reply", channel, 11);
      }
    }
    assert.deepEqual(noticeControls(events, 10, false).missing, []);
    assert.equal(allows("unreachable", "physical"), false);
    record("sent", "physical");
    assert.equal(allows("sent", "physical", 11), false);
    assert.equal(allows("seen", "physical"), false);
    assert.equal(allows("protest_pending"), false);
    record("no_reply", "physical");
    assert.equal(allows("protest_pending", null, 11), true);
    record("replied", "physical");
    assert.equal(allows("protest_pending", null, 11), false);
  }
});

test("Visualização tardia do WhatsApp dispensa carta e habilita a fila de protesto por boleto", () => {
  for (const channel of [wa, other]) {
    const { record, allows, status } = journey();
    record("sent", channel);
    record("no_reply", channel);
    record("unreachable", channel === wa ? other : wa);
    record("unreachable", "email");
    assert.equal(allows("sent", "physical"), true);
    record("seen", channel, 11);
    assert.equal(allows("sent", "physical"), false);
    assert.equal(allows("protest_sent"), false);
    assert.equal(allows("protested"), false);
    record("protest_pending");
    assert.equal(status(), "protest_pending");
    assert.equal(status(11), "ar_sent");
    assert.equal(allows("protest_pending"), false);
    assert.equal(allows("protest_sent", null, 11), false);
    assert.equal(allows("protested"), false);
    record("protest_sent");
    assert.equal(status(), "protest_sent");
    assert.equal(allows("protested", null, 11), false);
    record("protested");
    assert.equal(status(), "protested");
    assert.equal(allows("protested"), false);
    assert.equal(allows("protest_pending", null, 11), true);
    assert.equal(allows("protest_pending", null, 11, true), false);
  }
});

test("Resposta tardia pausa a fila em outros boletos e preserva os encaminhamentos já feitos", () => {
  const { record, status, allows } = journey();
  record("sent", wa);
  record("sent", "email");
  record("seen", wa);
  assert.equal(allows("sent", other), false);
  assert.equal(allows("unreachable", other), false);
  record("protest_pending");
  record("protest_pending", null, 11);
  record("protest_sent", null, 11);
  record("replied", "email", 12);
  assert.equal(status(), "replied");
  assert.equal(status(11), "protest_sent");
  assert.equal(status(12), "replied");
  assert.equal(allows("protest_sent"), false);
  assert.equal(allows("protested", null, 11), false);
  assert.equal(allows("protest_pending", null, 12), false);
  assert.equal(allows("replied", "email"), false);
  record("replied", wa);
});

test("Resposta digital após postagem impede novo encaminhamento, inclusive sem visualização", () => {
  const { record, allows, status } = journey();
  record("unreachable", wa);
  record("unreachable", other);
  record("sent", "email");
  record("no_reply", "email");
  record("sent", "physical");
  record("no_reply", "physical");
  record("replied", "email");
  assert.equal(status(), "replied");
  assert.equal(allows("protest_pending"), false);
});
