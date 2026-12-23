import { z } from "zod";

export const contractLabels = {
  unknown: "A conferir",
  pending: "Assinatura pendente",
  signed: "Assinado",
} as const;

export const stageLabels = {
  open: "Em aberto",
  review: "Para conferir",
  closed: "Concluídos",
} as const;

const timestamp = z.string().datetime({ offset: true }).nullable();
const text = z.string().trim().min(1);
const count = z.number().int().safe().nonnegative();
const pageSchema = z.object({
  units: z.array(z.object({
    code: text, name: text, since: z.string().date().nullable(), updated_at: timestamp, last_error: z.boolean(),
  })).min(1),
  total: count,
  items: z.array(z.object({
    id: z.string().uuid(),
    unit_code: text,
    unit_name: text,
    patient_name: text,
    approved_on: z.string().date(),
    report_on: z.string().date().nullable(),
    auto_source: z.enum(["partial", "explicit"]).nullish(),
    posted_on: z.string().date().nullable(),
    paid_on: z.string().date().nullable(),
    estimate_found: z.boolean(),
    treatment_id: text,
    amount_cents: count,
    checkout_cents: count,
    notes: z.string().trim().nullable(),
    contract: z.enum(["signed", "pending", "unknown"]),
    nezva_signed: z.boolean().nullable(),
    nezva_at: timestamp,
    stage: z.enum(["open", "review", "closed"]),
    revision: count,
  })).max(250),
});

export type CheckoutList = z.infer<typeof pageSchema>;
export type Checkout = CheckoutList["items"][number];

export function checkoutUnit(unit: string) {
  if (unit === "todas") return null;
  if (unit === "salto") return "salto_de_pirapora";
  return unit;
}

// Exibir a lista somente quando todas as páginas forem compatíveis entre si e com a unidade selecionada.
export async function readCheckoutPages(unit: string, fetchPage: (code: string | null, offset: number) => Promise<unknown>) {
  const code = checkoutUnit(unit);
  const ids = new Set<string>();
  const items: Checkout[] = [];
  let initial: CheckoutList | undefined;
  for (;;) {
    const page = pageSchema.parse(await fetchPage(code, items.length));
    page.units.sort((a, b) => a.code.localeCompare(b.code));
    initial ??= page;
    const allowed = new Set(page.units.map(u => u.code));
    if (allowed.size !== page.units.length || (code !== null && (allowed.size !== 1 || !allowed.has(code))) ||
      page.total !== initial.total || JSON.stringify(page.units) !== JSON.stringify(initial.units) ||
      page.items.length !== Math.min(250, page.total - items.length)) {
      throw new Error("A lista mudou durante a consulta.");
    }
    for (const row of page.items) {
      if (ids.has(row.id) || !allowed.has(row.unit_code)) throw new Error("Lista de checkouts inconsistente.");
      ids.add(row.id);
      items.push(row);
    }
    if (items.length === page.total) return { ...initial, items };
  }
}

export const noteLabels = { yes: "Com observação", no: "Sem observação", unavailable: "Observação indisponível" } as const;

export function noteState(row: Checkout) {
  if (!row.estimate_found) return "unavailable";
  return row.notes?.trim() ? "yes" : "no";
}

export const sourceLabels = {
  partial: "Parcial identificado pelo LYVRA",
  explicit: "Parcial sinalizado pelo Clinicorp",
  report: "Relatório do Clinicorp",
  manual: "Conferência da equipe",
  review: "Triagem",
} as const;

// A situação é definida pelo servidor. Uma diferença de valores isolada não identifica a origem.
export function checkoutSource(row: Checkout) {
  if (row.report_on) return "report";
  if (row.auto_source) return row.auto_source;
  return row.stage === "review" ? "review" : "manual";
}

export const emptyFilters = { search: "", month: "", notes: "", contract: "", source: "" };
const normalize = (value: string) => value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function filterCheckouts(rows: Checkout[], filters: typeof emptyFilters) {
  const search = normalize(filters.search);
  const grouped: Record<Checkout["stage"], Checkout[]> = { open: [], review: [], closed: [] };
  for (const row of rows) {
    if (filters.month && row.approved_on.slice(0, 7) !== filters.month) continue;
    if (filters.contract && row.contract !== filters.contract) continue;
    if (filters.source && checkoutSource(row) !== filters.source) continue;
    if (filters.notes && filters.notes !== noteState(row)) continue;
    if (search && !normalize(row.patient_name).includes(search) && !(row.estimate_found && row.treatment_id.includes(search))) continue;
    grouped[row.stage].push(row);
  }
  return grouped;
}
