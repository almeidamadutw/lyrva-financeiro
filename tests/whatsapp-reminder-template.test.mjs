import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyTemplate,
  TEMPLATE_BODY,
  TEMPLATE_LANGUAGE,
  TEMPLATE_NAME,
} from "../supabase/functions/whatsapp-reminder-template-check/template.ts";

const body = { type: "BODY", text: TEMPLATE_BODY };
const approved = {
  name: TEMPLATE_NAME,
  language: TEMPLATE_LANGUAGE,
  status: "APPROVED",
  category: "UTILITY",
  parameter_format: "POSITIONAL",
  components: [body],
};

test("confirma somente o modelo D0 de utilidade em português com o texto esperado", () => {
  assert.equal(classifyTemplate([approved]), "approved");
  assert.equal(classifyTemplate([{ ...approved, components: [{ ...body, text: TEMPLATE_BODY.replaceAll("\n", " ") }] }]), "approved");
  assert.equal(classifyTemplate([{ ...approved, name: "lembrete_boleto_vespera" }, { ...approved, language: "en_US" }]), "missing");
  assert.equal(classifyTemplate([{ ...approved, category: "MARKETING" }]), "different_content");
  assert.equal(classifyTemplate([{ ...approved, parameter_format: "NAMED" }]), "different_content");
});

test("recusa texto diferente e componentes extras, inclusive anexos e botões", () => {
  for (const text of [TEMPLATE_BODY.replace("hoje", "amanhã"), `${TEMPLATE_BODY}\nValor: {{4}}`, `${TEMPLATE_BODY}\nParcela: {{4}}`]) {
    assert.equal(classifyTemplate([{ ...approved, components: [{ ...body, text }] }]), "different_content");
  }
  for (const type of ["HEADER", "BUTTONS"]) {
    assert.equal(classifyTemplate([{ ...approved, components: [body, { type }] }]), "different_content");
  }
});

test("mantém pendência, reprovação e resultados ambíguos fora da aprovação", () => {
  assert.equal(classifyTemplate([]), "missing");
  assert.equal(classifyTemplate([approved, approved]), "unavailable");
  assert.equal(classifyTemplate([{ ...approved, status: "PENDING" }]), "pending");
  assert.equal(classifyTemplate([{ ...approved, status: "IN_APPEAL" }]), "pending");
  assert.equal(classifyTemplate([{ ...approved, status: "REJECTED" }]), "rejected");
  assert.equal(classifyTemplate([{ ...approved, status: "PAUSED" }]), "inactive");
});
