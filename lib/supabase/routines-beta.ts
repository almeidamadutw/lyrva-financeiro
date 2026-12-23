import { z } from "zod";

const units = [
  { id: 1, code: "sorocaba", name: "Sorocaba" },
  { id: 2, code: "salto_de_pirapora", name: "Salto de Pirapora" },
] as const;
const launch = "2026-12-23";
const change = z.object({
  day: z.string().date(), key: z.string(), done: z.boolean(), version: z.number().int().min(0).max(999999999),
}).strict();
type Event = z.infer<typeof change> & { at: string; actor: string };
type Args = { p_month: string; p_unit_code?: string | null; p_change?: unknown };

const reject = (code: "22023" | "42501" | "40001", message: string) =>
  Response.json({ code, message }, { status: code === "42501" ? 403 : code === "40001" ? 409 : 400 });
const denied = () => reject("42501", "Escolha uma unidade disponível.");

// 'today' comes from the beta client's clock in São Paulo. UTC here is only
// calendar arithmetic, to avoid moving a date when the browser uses another zone.
function calendar(month: string) {
  const [year, number] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const schedule: { day: string; key: string }[] = [];
  let firstBusiness = "";
  for (let n = 1; n <= last; n++) {
    const date = new Date(Date.UTC(year, number - 1, n));
    const day = date.toISOString().slice(0, 10), weekday = date.getUTCDay();
    if (!firstBusiness && weekday > 0 && weekday < 6 && !["01-01", "05-01", "11-02"].includes(day.slice(5))) {
      firstBusiness = day;
    }
    if (day < launch) continue;
    const keys = ["payables", "receivables", "collections", "history"];
    if (weekday === 1) keys.push("weekly_review", "week_ahead");
    if (weekday === 5) keys.push("weekly_results");
    if (day === firstBusiness) keys.push("opening", "monthly_outlook", "report");
    if (n === last) keys.push("closing");
    for (const key of keys) schedule.push({ day, key });
  }
  return { firstBusiness, schedule };
}

export function createRoutinesBeta() {
  const records = new Map<string, Event[]>();
  return ({ p_month: month, p_unit_code: code, p_change }: Args, today: string): Response => {
    const selected = units.filter(u => code == null || u.code === code);
    if (!selected.length) return denied();
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month) ||
      month < "2026-12-01" || month > today) {
      return reject("22023", "Confira o mês das rotinas.");
    }
    const { firstBusiness, schedule } = calendar(month);
    const rows = selected.map(unit => {
      const history = records.get(unit.code + "/" + month) ?? [];
      const items = schedule.map(({ day, key }) => history.find(e => e.day === day && e.key === key) ??
        { day, key, done: false, version: 0, at: null, actor: null });
      return { ...unit, firstBusiness, items, history };
    });
    if (p_change != null) {
      if (rows.length !== 1) return reject("22023", "Selecione uma unidade para alterar a rotina.");
      const parsed = change.safeParse(p_change);
      if (!parsed.success) return reject("22023", "Confira os dados da rotina.");
      const { day, key, version, done } = parsed.data;
      const unit = rows[0];
      const index = unit.items.findIndex(item => item.day === day && item.key === key);
      if (index < 0 || day > today) return reject("22023", "Rotina indisponível para essa data.");
      const current = unit.items[index];
      if (current.version !== version || current.done === done) {
        return reject("40001", "A rotina já foi atualizada. Recarregue o mês.");
      }
      const event = { day, key, done, version: version + 1, at: new Date().toISOString(), actor: "Suporte · Beta" };
      unit.items[index] = event;
      unit.history.unshift(event);
      records.set(unit.code + "/" + month, unit.history);
    }
    return Response.json({ today, month, units: rows });
  };
}

// A separate fictional sample for the goals panel, independent of the few
// editable cases in the beta portfolio. Counts are per patient and clinic,
// except for channel coverage, which counts monthly attempts.
const goals = [
  { code: "sorocaba", eligible: 48, followed: 42, multiple: 19, reviewedWeek: 16, over90: 8,
    reviewed90: 6, missingChannel: 2, attempts: 57, awaiting: 6 },
  { code: "salto_de_pirapora", eligible: 32, followed: 29, multiple: 12, reviewedWeek: 11, over90: 4,
    reviewed90: 4, missingChannel: 0, attempts: 35, awaiting: 3 },
];
export function goalsBeta(unitCode?: string | null): Response {
  const selected = goals.filter(row => unitCode == null || unitCode === "" || unitCode === "todas" || row.code === unitCode);
  return selected.length ? Response.json({ units: selected }) : denied();
}

// Reviewing a bill does not create a collection attempt or change its stage.
export function createReviewBeta() {
  const records = new Map<number, { day: string; actor: string; at: string }[]>();
  return (caseId: number, register: boolean, today: string): Response => {
    const history = records.get(caseId) ?? [];
    const reviewed = history.some(event => event.day === today);
    if (register === true && !reviewed) {
      history.unshift({ day: today, actor: "Suporte · Beta", at: new Date().toISOString() });
      records.set(caseId, history);
    }
    return Response.json({ history, canRegister: !reviewed && register !== true });
  };
}
