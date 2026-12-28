import type { Basis, Book, Flow } from "../finance-book";
import { byCategory } from "../finance-book.ts";
import type { Closing, ClosingEvent, Statement } from "../monthly-closing";

type Unit = { id: number; code: string };
type ExampleBook = Book & { source: Flow; basis: Basis };
type Review = Pick<Basis, "openingCents" | "revenueCents" | "extraCostsCents" | "excludedCents" | "note" | "revision">;
const validCents = (n: unknown, min = 0): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= 99999999999;

function coveredDays(month: string, today: string) {
  if (month.slice(0, 7) === today.slice(0, 7)) return Number(today.slice(-2));
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

// Simulated data is deterministic per unit/period. Totals, methods, expenses and
// daily movements all come from the same rows, including in a partial month.
function exampleBook(month: string, coveredDays: number, today: string, stamp: string, n: number, saved?: Review): ExampleBook {
  const expenses: Flow["expenses"] = [];
  const days = Array.from({ length: coveredDays }, (_, i) => {
    const day = month.slice(0, 8) + String(i + 1).padStart(2, "0");
    const inCents = 51400 + n * 540 + (i * 13739) % 41000;
    let outCents = 0;
    const expense = (category: string, cents: number) => {
      expenses.push({ day, category, cents, competence: month });
      outCents += cents;
    };
    if (i === 0) expense("Aluguel", 169000 + n * 2100);
    if (i === 5) expense("Folha de pagamento", 364000 + n * 5100);
    if (i === 13) expense("Energia", 32100 + n * 330);
    if (i === 19) expense("Impostos", 68400 + n * 1200);
    if (i % 6 === 1) expense("Materiais", 26350 + n * 460 + i * 120);
    return { day, inCents, outCents };
  });
  const inCents = days.reduce((sum, day) => sum + day.inCents, 0);
  const outCents = days.reduce((sum, day) => sum + day.outCents, 0);
  // A separate simulated clinical total keeps sales, receipts and procedures distinct.
  const automaticRevenueCents = inCents + n * 1600;
  const part = Math.floor(inCents / 10);
  const expected = (Number(today.slice(0, 4)) - 2026) * 12 + Number(today.slice(5, 7));
  return {
    checkedAt: stamp, throughDay: days[days.length - 1].day, failed: false,
    source: {
      salesCents: inCents + n * 5400, inCents, outCents, forecastInCents: n * 2450, forecastOutCents: n * 1180,
      methods: { cash: part, bank_slip: 2 * part, credit_card: 4 * part, debit_card: part,
        transfer: inCents - 8 * part, check: 0, health_insurance: 0 },
      days, expenses,
    },
    basis: {
      periods: expected, expected, expenseCents: outCents, undatedCents: 0,
      revision: 0, openingCents: 324000 + n * 3100,
      extraCostsCents: 0, excludedCents: 0, note: null, ...saved,
      automaticRevenueCents, procedureCount: coveredDays * 3 + n, revenueIssue: null,
      revenueSource: saved?.revenueCents == null ? "clinicorp" : "manual",
      revenueCents: saved?.revenueCents ?? automaticRevenueCents,
    },
  };
}

export function example(unitId: number, month: string, today: string, stamp: string, saved?: Review): Statement & { finance: ExampleBook } {
  const days = coveredDays(month, today);
  const n = unitId * 12 + Number(month.slice(5, 7)) + (Number(month.slice(0, 4)) - 2026) * 5;
  return {
    finance: exampleBook(month, days, today, stamp, n, saved),
    receipts: { count: n, receivedCents: n * 31550, uncertainCount: 0, confirmedOnlyCents: 84500,
      confirmedOnlyCount: 2, coveredDays: days, lastSyncAt: stamp },
    collections: { count: 3, overdueCents: 59000, unverified: 1, agreements: 2, agreedCents: 45000 },
    invoices: { total: 9, issued: 6, sent: 5, pending: 1, unissued: 2 },
    checkouts: { open: 2, review: 1, gapCents: 135000, checkedAt: stamp, syncError: false },
    terminations: { count: 2, unsigned: 1, receiveCents: 40000, refundCents: 12000 },
    attendance: { pending: 1, awaitingApproval: 1, approved: 2, paid: 8, dueCents: 120000, paidCents: 320000 },
  };
}

// Match JSONB equality regardless of key order, ignoring refresh times.
const values = (input: unknown) => JSON.stringify(input, (key, value) => {
  if (key === "lastSyncAt" || key === "checkedAt") return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]));
});

const reject = (code: string, message: string) =>
  Response.json({ code, message }, { status: code === "42501" ? 403 : code === "40001" ? 409 : 400 });

export function createMonthlyBeta(stamp: string, units: readonly Unit[] = []) {
  const records = new Map<string, ClosingEvent[]>();
  const reviews = new Map<string, Review>();
  function dreMonth(unit: Unit, month: string, today: string) {
    const key = unit.code + "/" + month;
    const book = example(unit.id, month, today, stamp, reviews.get(key)).finance;
    const { source, basis } = book;
    // Beta payments all fall in their own competence. Export only the DRE fields.
    return {
      month, checkedAt: book.checkedAt, throughDay: book.throughDay,
      closed: records.get(key)?.[0]?.action === "close",
      available: true, failed: book.failed, incomeReview: !!source.incomeReview,
      excludedAccount: !!source.excludedAccount, partialHistory: basis.periods < basis.expected,
      receivedCents: source.inCents, paidCents: source.outCents, salesCents: source.salesCents,
      expenseCents: basis.expenseCents,
      undatedCents: basis.undatedCents, revenueCents: basis.revenueCents,
      automaticRevenueCents: basis.automaticRevenueCents, procedureCount: basis.procedureCount,
      revenueSource: basis.revenueSource, revenueIssue: basis.revenueIssue,
      extraCostsCents: basis.extraCostsCents, excludedCents: basis.excludedCents,
      categories: byCategory(source.expenses.filter(row => row.competence === month)),
    };
  }
  return (rpc: "monthly_closing" | "set_month_basis" | "monthly_dre", args: Record<string, unknown>,
    unit: Unit | undefined, today: string) => {
    const { p_month: month, p_action: action = "read", p_revision: revision = 0, p_note: rawNote } = args;
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month) ||
        month < "2026-01-01" || month > today || (action !== "read" && action !== "close" && action !== "reopen")) {
      return reject("22023", "Confira a competência e a operação.");
    }
    if (rpc === "monthly_dre") {
      if (!units.length) return reject("42501", "Sem unidade disponível.");
      if (Object.keys(args).some(key => key !== "p_month")) return reject("22023", "Informe apenas a competência.");
      const [year, end] = month.split("-").map(Number);
      const periods = Array.from({ length: 12 }, (_, i) =>
        new Date(Date.UTC(year, end - 12 + i, 1)).toISOString().slice(0, 10)).filter(m => m >= "2026-01-01");
      return Response.json({
        month, today, readAt: new Date().toISOString(),
        units: units.map(u => ({ code: u.code, months: periods.map(m => dreMonth(u, m, today)) })),
      });
    }
    if (!unit || unit.code !== args.p_unit_code) return reject("42501", "Escolha uma unidade.");
    const current = month.slice(0, 7) === today.slice(0, 7);
    const key = unit.code + "/" + month;
    const history = records.get(key) ?? [];
    const live = example(unit.id, month, today, stamp, reviews.get(key));
    const note = typeof rawNote === "string" ? rawNote.replace(/\s+/g, " ").trim() || null : null;
    if (rpc === "set_month_basis") {
      const basis = live.finance?.basis;
      const { p_opening: opening, p_revenue: revenue, p_extra: extra, p_excluded: excluded } = args;
      if (!basis || !validCents(args.p_revision) || (opening !== null && !validCents(opening, -99999999999))
        || (revenue !== null && !validCents(revenue)) || !validCents(extra) || !validCents(excluded)
        || (rawNote !== null && typeof rawNote !== "string") || (note && Array.from(note).length > 400)
        || ((extra > 0 || excluded > 0) && !note)) {
        return reject("22023", "Confira os valores e justifique os ajustes.");
      }
      if (history[0]?.action === "close") return reject("22023", "Reabra o mês antes de alterar a base.");
      if (revision !== basis.revision) return reject("40001", "Dados alterados. Atualize a consulta.");
      if (excluded > basis.expenseCents) return reject("22023", "O valor excluído supera as despesas.");
      reviews.set(key, { revision: basis.revision + 1, openingCents: opening, revenueCents: revenue,
        extraCostsCents: extra, excludedCents: excluded, note });
      return Response.json(true);
    }
    const readAt = new Date().toISOString();
    if (action !== "read") {
      if ((note && Array.from(note).length > 400) || (action === "reopen" && !note)) {
        return reject("22023", "Confira a justificativa de até 400 caracteres.");
      }
      if (revision !== history.length || (history[0]?.action === "close") !== (action === "reopen")) {
        return reject("40001", "O fechamento mudou. Atualize a prévia.");
      }
      if (current) return reject("22023", "O mês ainda está em andamento.");
      if (action === "close" && values(live) !== values(args.p_preview)) {
        return reject("40001", "Os valores mudaram. Atualize e confira novamente.");
      }
      history.unshift({ revision: history.length + 1, action, actor: "Suporte · Beta", at: readAt,
        note, report: action === "close" ? live : null });
      records.set(key, history);
    }
    return Response.json({ unit: unit.code, month, canClose: true, revision: history.length, live, history,
      readAt, blocked: current ? ["month"] : [] } satisfies Closing);
  };
}
