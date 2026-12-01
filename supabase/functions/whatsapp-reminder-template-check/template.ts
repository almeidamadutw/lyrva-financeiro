export const TEMPLATE_BODY = `Oi, {{1}}! Tudo bem? 💜 Aqui é da Casal Odonto. Passando só pra lembrar que seu boleto vence hoje.

*Se você já fez o pagamento, pode desconsiderar o lembrete. Se tiver alguma dúvida, é só chamar a gente por aqui!*`;

type Template = {
  name?: unknown;
  language?: unknown;
  status?: unknown;
  parameter_format?: unknown;
  components?: { type?: unknown; format?: unknown; text?: unknown }[];
};

function normalize(text: string) {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

export function classifyTemplate(templates: Template[], name: string, language: string) {
  const matches = templates.filter(template => template?.name === name && template.language === language);
  if (!matches.length) return "missing";
  if (matches.length !== 1) return "unavailable";
  const [template] = matches;
  if (template.status === "PENDING" || template.status === "IN_APPEAL") return "pending";
  if (template.status === "REJECTED") return "rejected";
  if (template.status !== "APPROVED") return "inactive";

  const parts = Array.isArray(template.components) ? template.components : [];
  const header = parts.find(part => part?.type === "HEADER");
  const body = parts.find(part => part?.type === "BODY");
  const matchesContent = (!template.parameter_format || template.parameter_format === "POSITIONAL") &&
    parts.length === 2 && header?.format === "IMAGE" && typeof body?.text === "string" &&
    normalize(body.text) === normalize(TEMPLATE_BODY);
  return matchesContent ? "approved" : "different_content";
}
