import type { Closing, ClosingEvent, Statement } from "../monthly-closing";

// Fixed examples for testing the report workflow, separate from the other beta screens.
function example(unitId: number, month: string, coveredDays: number, stamp: string): Statement {
  const n = unitId * 12 + Number(month.slice(5, 7));
  return {
    receipts: { count: n, receivedCents: n * 31550, uncertainCount: 0, confirmedOnlyCents: 84500,
      confirmedOnlyCount: 2, coveredDays, lastSyncAt: stamp },
    collections: { count: 3, overdueCents: 59000, unverified: 1, agreements: 2, agreedCents: 45000 },
    invoices: { total: 9, issued: 6, sent: 5, pending: 1, unissued: 2 },
    checkouts: { open: 2, review: 1, gapCents: 135000, checkedAt: stamp, syncError: false },
    terminations: { count: 2, unsigned: 1, receiveCents: 40000, refundCents: 12000 },
    attendance: { pending: 1, awaitingApproval: 1, approved: 2, paid: 8, dueCents: 120000, paidCents: 320000 },
  };
}

// Match JSONB equality regardless of key order, ignoring only the two refresh times.
const values = (input: unknown) => JSON.stringify(input, (key, value) => {
  if (key === "lastSyncAt" || key === "checkedAt") return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]));
});

const reject = (code: string, message: string) =>
  Response.json({ code, message }, { status: code === "42501" ? 403 : code === "40001" ? 409 : 400 });

export function createMonthlyBeta(stamp: string) {
  const records = new Map<string, ClosingEvent[]>();
  return (args: Record<string, unknown>, unit: { id: number; code: string } | undefined, today: string) => {
    const { p_month: month, p_action: action = "read", p_revision: revision = 0, p_note: rawNote } = args;
    if (!unit || unit.code !== args.p_unit_code) return reject("42501", "Escolha uma unidade.");
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month) ||
        month < "2026-01-01" || month > today || (action !== "read" && action !== "close" && action !== "reopen")) {
      return reject("22023", "Confira a competência e a operação.");
    }
    const current = month.slice(0, 7) === today.slice(0, 7);
    const days = current ? Number(today.slice(-2)) : new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    const live = example(unit.id, month, days, stamp);
    const key = unit.code + "/" + month;
    const history = records.get(key) ?? [];
    const readAt = new Date().toISOString();
    if (action !== "read") {
      const note = typeof rawNote === "string" ? rawNote.replace(/\s+/g, " ").trim() || null : null;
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
