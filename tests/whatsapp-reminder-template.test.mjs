import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyTemplate,
  TEMPLATE_BODY,
} from "../supabase/functions/whatsapp-reminder-template-check/template.ts";

const body = { type: "BODY", text: TEMPLATE_BODY };
const header = { type: "HEADER", format: "IMAGE" };
const approved = {
  name: "lembrete_boleto",
  language: "pt_BR",
  status: "APPROVED",
  category: "MARKETING",
  parameter_format: "POSITIONAL",
  components: [header, body],
};
const checkSalto = templates => classifyTemplate(templates, "lembrete_boleto", "pt_BR");

test("confirma os modelos existentes com imagem e o texto de vencimento das duas unidades", () => {
  const sorocaba = { ...approved, name: "lembrete_boleto_vespera" };
  assert.equal(checkSalto([approved]), "approved");
  assert.equal(classifyTemplate([sorocaba], "lembrete_boleto_vespera", "pt_BR"), "approved");
  assert.equal(checkSalto([{ ...approved, components: [header, { ...body, text: TEMPLATE_BODY.replaceAll("\n", " ") }] }]), "approved");
  assert.equal(checkSalto([sorocaba, { ...approved, language: "en_US" }]), "missing");
  assert.equal(checkSalto([{ ...approved, parameter_format: "NAMED" }]), "different_content");
});

test("detecta texto ou componentes diferentes do modelo aprovado", () => {
  for (const text of [TEMPLATE_BODY.replace("hoje", "amanhã"), `${TEMPLATE_BODY}\nValor: {{2}}`, `${TEMPLATE_BODY}\nParcela: {{2}}`]) {
    assert.equal(checkSalto([{ ...approved, components: [header, { ...body, text }] }]), "different_content");
  }
  assert.equal(checkSalto([{ ...approved, components: [body] }]), "different_content");
  assert.equal(checkSalto([{ ...approved, components: [{ ...header, format: "DOCUMENT" }, body] }]), "different_content");
  assert.equal(checkSalto([{ ...approved, components: [header, body, { type: "BUTTONS" }] }]), "different_content");
});

test("mantém pendência, reprovação e resultados ambíguos fora da aprovação", () => {
  assert.equal(checkSalto([]), "missing");
  assert.equal(checkSalto([approved, approved]), "unavailable");
  assert.equal(checkSalto([{ ...approved, status: "PENDING" }]), "pending");
  assert.equal(checkSalto([{ ...approved, status: "IN_APPEAL" }]), "pending");
  assert.equal(checkSalto([{ ...approved, status: "REJECTED" }]), "rejected");
  assert.equal(checkSalto([{ ...approved, status: "PAUSED" }]), "inactive");
});
