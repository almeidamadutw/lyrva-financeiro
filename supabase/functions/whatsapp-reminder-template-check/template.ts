export const TEMPLATE_NAME = "lembrete_boleto_vencimento";
export const TEMPLATE_LANGUAGE = "pt_BR";
export const TEMPLATE_BODY = `Olá, {{1}}! 💚

Aqui é a equipe financeira da Casal Odonto, unidade {{2}}.

Passamos para lembrar que seu boleto vence hoje, {{3}}.

Se você já realizou o pagamento, pode desconsiderar este lembrete. Caso tenha alguma dúvida, nossa equipe está à disposição por aqui.

Casal Odonto 💚`;

type Template = {
  name?: unknown;
  language?: unknown;
  category?: unknown;
  status?: unknown;
  parameter_format?: unknown;
  components?: { type?: unknown; text?: unknown }[];
};

function normalize(text: string) {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

export function classifyTemplate(templates: Template[]) {
  const matches = templates.filter(template => template?.name === TEMPLATE_NAME && template.language === TEMPLATE_LANGUAGE);
  if (!matches.length) return "missing";
  if (matches.length !== 1) return "unavailable";
  const [template] = matches;
  if (template.status === "PENDING" || template.status === "IN_APPEAL") return "pending";
  if (template.status === "REJECTED") return "rejected";
  if (template.status !== "APPROVED") return "inactive";

  const [body] = Array.isArray(template.components) ? template.components : [];
  const matchesContent = template.category === "UTILITY" &&
    (!template.parameter_format || template.parameter_format === "POSITIONAL") &&
    template.components?.length === 1 && body?.type === "BODY" && typeof body.text === "string" &&
    normalize(body.text) === normalize(TEMPLATE_BODY);
  return matchesContent ? "approved" : "different_content";
}
