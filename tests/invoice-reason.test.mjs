import test from "node:test";
import assert from "node:assert/strict";
import { invoiceReason } from "../lib/invoice-reason.ts";

test("erro de autorização não equivale a nota autorizada ou ausente", () => {
  const reason = invoiceReason("divergence", { clinicorp_status: "ErrorAutorized" });
  assert.match(reason, /erro ao autorizar/);
  assert.doesNotMatch(reason, /não encontrou confirmação/);
  assert.equal(invoiceReason("issued", { clinicorp_status: "ErrorAutorized" }), undefined);
});

test("expressa a ausência de confirmação e evita presumir rejeição", () => {
  const reason = invoiceReason("divergence", { clinicorp_emission_review: { reason: "sem_confirmacao_de_nfse_no_clinicorp" } });
  assert.match(reason, /revisão não encontrou confirmação/);
  assert.doesNotMatch(reason, /rejeição/);
});

test("divergência sem motivo reconhecido não mostra notas ou metadados livres", () => {
  for (const metadata of [null, [], "texto", { clinicorp_status: "Autorized", clinicorp_emission_review: { reason: "texto privado" } }]) {
    const reason = invoiceReason("divergence", metadata);
    assert.match(reason, /Não há motivo detalhado/);
    assert.doesNotMatch(reason, /privado|rejeição/);
  }
});
