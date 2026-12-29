import { z } from "zod";

export const nfsePageSize = 50;
export const nfsePfxLimit = 256 * 1024;

const instant = z.string().datetime({ offset: true }).nullable();
const count = z.number().int().safe().nonnegative();
const date = z.string().date();
const invoice = z.object({
  number: z.string().regex(/^[0-9]{1,20}$/),
  issuedOn: date, competence: date, cents: count,
  status: z.enum(["active", "cancelled", "replaced"]),
  match: z.enum(["candidate", "ambiguous", "unmatched", "none"]),
  paidOn: date.nullable(),
}).strict().refine(row => {
  if (row.status !== "active" && row.match !== "none") return false;
  return row.match === "candidate" ? row.paidOn === row.issuedOn || row.paidOn === row.competence : row.paidOn === null;
});

// Only fields required for the pilot may cross the server/browser boundary.
export const nfsePosition = z.object({
  unit: z.literal("sorocaba"), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  offset: count.multipleOf(nfsePageSize), connected: z.boolean(), issuerSuffix: z.string().regex(/^[A-Z0-9]{4}$/),
  expiresAt: instant, lastSuccess: instant, nextTry: instant,
  latest: z.enum(["disconnected","running","success","more","certificate","denied","rate_limit","unavailable","invalid_response"]),
  total: count, activeCount: count, activeCents: count, matchedCount: count, items: z.array(invoice).max(nfsePageSize),
}).strict().refine(data => {
  const { items, total, offset, activeCount, matchedCount, activeCents } = data;
  if (items.length !== Math.min(nfsePageSize, Math.max(0, total - offset)) ||
      items.some(i => i.issuedOn.slice(0, 7) !== data.month) ||
      matchedCount > activeCount || activeCount > total || (!activeCount && activeCents !== 0)) return false;
  const active = items.filter(i => i.status === "active");
  const candidates = active.filter(i => i.match === "candidate").length;
  const cents = active.reduce((sum, i) => sum + i.cents, 0);
  return candidates <= matchedCount && active.length - candidates <= activeCount - matchedCount &&
    items.length - active.length <= total - activeCount &&
    (active.length === activeCount ? cents === activeCents : cents <= activeCents);
});

export type NfsePosition = z.infer<typeof nfsePosition>;

const problems = {
  certificate: "Confira o arquivo .pfx de Sorocaba, a validade do certificado e a senha.",
  denied: "O ambiente nacional não autorizou a consulta. Confira se o certificado tem acesso ao CNPJ de Sorocaba.",
  rate_limit: "O ambiente nacional limitou as consultas. Aguarde antes de tentar novamente.",
  invalid_response: "A resposta do ambiente nacional não passou na conferência. Nenhuma nota desse lote foi importada.",
  forbidden: "Acesso indisponível. Reabra o beta pelo Hub com a conta de suporte autorizada.",
  busy: "Há outra consulta em andamento. Atualize a tela em alguns instantes.",
  bad_request: "Confira os dados informados e tente novamente.",
  unavailable: "Não foi possível confirmar a operação. Atualize a tela para verificar a situação.",
} as const;

export function nfseProblem(code: unknown) {
  return typeof code === "string" && Object.hasOwn(problems, code) ?
    problems[code as keyof typeof problems] : problems.unavailable;
}
