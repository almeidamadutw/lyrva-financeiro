import { z } from "zod";
import type { OpenBill } from "../payables-import";
import { matchesDate, plus, spDay, total, type Order, type PayUnit } from "../payables.ts";
import { example } from "./monthly-beta.ts";

const units = [
  { id: 1, code: "sorocaba", name: "Sorocaba" },
  { id: 2, code: "salto_de_pirapora", name: "Salto de Pirapora" },
] as const;
type Unit = typeof units[number];
type Args = { p_month: string; p_unit_code?: string | null; p_change?: unknown };
const actor = "Suporte · Beta";
const error = (message: string, code = "22023") =>
  Response.json({ code, message }, { status: code === "42501" ? 403 : code === "40001" ? 409 : 400 });

// Match the database checks even for direct beta RPC calls. Zod also supplies
// a fresh object in schema order for JSONB-equivalent comparisons.
const label = z.string().refine(s => !/\p{Cc}/u.test(s) && s.trim() !== "" && Array.from(s.trim()).length <= 120);
const cents = z.number().int().min(0).max(99999999999);
const revision = z.number().int().min(0).max(999999999);
const items = z.array(z.object({
  id: label.refine(s => Array.from(s).length <= 100), supplier: label, category: label,
  due: z.string().date().refine(d => d >= "1990-01-01" && d <= "2100-12-31"),
  cents: cents.positive(), kind: z.enum(["fixed","variable","unknown"]),
  interestCents: cents.nullable(), penaltyCents: cents.nullable(),
}).strict()).min(1).max(1000).refine(rows =>
  new Set(rows.map(row => row.id.trim().toLowerCase())).size === rows.length);
const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("position"), revision, items }).strict(),
  z.object({ action: z.literal("check"), revision, id: z.string().uuid(),
    ref: z.string().trim().regex(/^[A-Za-z0-9._/-]{1,100}$/).nullable() }).strict(),
]);

function seed(unit: Unit, today: string, stamp: string) {
  const prefix = unit.id === 1 ? "SOR" : "SAL";
  const order = (n: number, status: Order["status"], checked: boolean): Order => ({
    id: "aaa00000-0000-4000-8000-0000000000" + unit.id + n,
    code: prefix + "-00" + n, date: plus(today, -n), status,
    reference: status === "recebido" ? "NF-" + prefix + n : null,
    ref: checked ? "CC-" + prefix + n : null, revision: checked ? 1 : 0,
    actor: checked ? actor : null, at: checked ? stamp : null,
  });
  const purchases = [order(1, "comprado", false), order(2, "recebido", false), order(3, "recebido", true)];
  const bill = (days: number, supplier: string, category: string, kind: OpenBill["kind"], amount: number): OpenBill => ({
    id: prefix + "-BETA-" + (days + 10), supplier: supplier + " Beta", category,
    due: plus(today, days), kind, cents: amount * unit.id,
    interestCents: days < 0 ? 430 * unit.id : 0,
    penaltyCents: days < 0 ? 1200 * unit.id : 0,
  });
  const initial = items.parse([
    bill(-4, "Dental", "Materiais", "variable", 60000),
    bill(0, "Condomínio", "Aluguel", "fixed", 175000),
    bill(6, "Dental", "Materiais", "variable", 35400),
    bill(7, "Energia", "Energia", "variable", 25900),
    bill(29, "Telefonia", "Telefone", "fixed", 9900),
    bill(30, "Serviços", "Serviços gerais", "unknown", 8000),
  ]);
  const position = { revision: 1, actor, at: stamp, items: initial };
  const imports = [{ revision: 1, actor, at: stamp, count: initial.length }];
  return { purchases, initial, position, imports, importedOn: today };
}

// The simulated external report is independent of saved positions and manual imports.
export function pilotSample(today: string, code: Unit["code"]) {
  const unit = units.find(u => u.code === code);
  if (!unit) throw Error("Unidade inválida.");
  return seed(unit, today, today+"T03:00:00Z").initial;
}

type State = ReturnType<typeof seed>;

function report(unit: Unit, state: State, month: string, today: string, stamp: string): PayUnit {
  const { source, basis, throughDay, checkedAt } = example(unit.id, month, today, stamp).finance;
  // Forecasts are tied to the simulated source. Importing a different list
  // of outstanding bills cannot change projected or realized cash.
  const outgoing = (range: "week" | "month") => total(state.initial.filter(bill => matchesDate(bill.due, today, range)));
  const incoming = 62000 + unit.id * 8600;
  return {
    code: unit.code, name: unit.name,
    forecast: { today, in7: incoming * 7, out7: outgoing("week"), in30: incoming * 30, out30: outgoing("month") },
    forecastAt: stamp, forecastError: false,
    purchasesAt: stamp, purchasesError: false, purchases: state.purchases,
    position: state.position, imports: state.imports,
    paidAt: checkedAt, through: throughDay, paidError: false,
    paidCents: source.outCents, paidRows: source.expenses,
    costs: source.expenses.map(({ day, category, cents }) => ({
      day, category, cents, count: 1,
      kind: category === "Aluguel" || category === "Folha de pagamento" ? "fixed" : "variable",
    })),
    cashCents: throughDay === today && basis.openingCents !== null
      ? basis.openingCents + source.inCents - source.outCents : null,
  };
}

// State belongs to a single support preview and is isolated by unit, even
// when the operator changes the displayed month.
export function createPayablesBeta() {
  const saved = new Map<string, State>();
  return ({ p_month: month, p_unit_code: code, p_change: input }: Args, today: string, source?: "robot" | "salto-robot"): Response => {
    if (source !== undefined && !((source === "robot" && code === "sorocaba") ||
        (source === "salto-robot" && code === "salto_de_pirapora"))) return error("Unidade fora do piloto.", "42501");
    const scope = units.filter(u => code == null || u.code === code);
    if (!scope.length) return error("Sem acesso à unidade.", "42501");
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month)
      || month < "2026-01-01" || month > today) return error("Mês inválido.");
    const now = new Date();
    const stamp = spDay(now) === today ? now.toISOString() : today + "T03:00:00.000Z";
    const stateFor = (unit: Unit) => {
      if (!saved.has(unit.code)) saved.set(unit.code, seed(unit, today, stamp));
      return saved.get(unit.code)!;
    };
    if (input != null) {
      if (scope.length !== 1) return error("Confira a unidade e a versão.");
      const parsed = change.safeParse(input);
      if (!parsed.success) return error("Confira a operação e os dados informados.");
      const update = parsed.data;
      if (source && update.action !== "position") return error("Operação indisponível.", "42501");
      const state = stateFor(scope[0]);
      if (update.action === "position") {
        if (update.revision !== state.position.revision) return error("Posição alterada.", "40001");
        if (state.importedOn !== today || JSON.stringify(state.position.items) !== JSON.stringify(update.items)) {
          const revision = update.revision + 1;
          const author = source ? "Automação · Beta" : actor;
          state.position = { revision, actor: author, at: stamp, items: update.items };
          state.importedOn = today;
          state.imports.unshift({ revision, actor: author, at: stamp, count: update.items.length });
          state.imports = state.imports.slice(0, 10);
        }
      } else {
        const row = state.purchases.find(p => p.id === update.id.toLowerCase());
        if (!row) return error("Pedido ou referência inválida.");
        if (update.revision !== row.revision) return error("Conferência alterada.", "40001");
        if ((row.revision % 2 === 0) === (update.ref === null)) return error("Etapa inválida.");
        Object.assign(row, { ref: update.ref, actor, at: stamp, revision: row.revision + 1 });
      }
    }
    return Response.json({ today, month, units: scope.map(u => report(u, stateFor(u), month, today, stamp)) });
  };
}
