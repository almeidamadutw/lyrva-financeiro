import { z } from "zod";

const date = z.string().date();
const instant = z.string().datetime({ offset: true });
const count = z.number().int().min(0).max(1000);
const cents = z.number().int().safe().nonnegative();
const label = z.string().trim().min(1).refine(s => Array.from(s).length <= 120 && !/[\p{Cc}\p{Cf}]/u.test(s));
const item = z.object({
  account: label, supplier: label.nullable(), category: label, due: date,
  kind: z.enum(["fixed", "variable", "unknown"]), cents: cents.max(99999999999),
}).strict();

const report = z.object({
  period: date, capturedAt: instant, items: z.array(item).min(1).max(1000),
  openCents: cents, paidCents: cents, totalCents: cents, paidCount: count, missingSuppliers: count,
}).strict();

// This is a read-only monthly snapshot, never an input to accounts_payable.
function monthlyPosition<U extends "sorocaba" | "salto_de_pirapora">(unit: U) {
  return z.object({
    unit: z.literal(unit), today: date, period: date, enabled: z.boolean(),
    latest: z.enum(["disabled", "probe_queued", "probe_running", "ready", "queued", "running", "success",
      "credentials_missing", "login_required", "wrong_unit", "authentication_failed", "challenge",
      "invalid_report", "collection_failed", "wrong_total", "timeout", "unavailable"]),
    requestedAt: instant.nullable(), completedAt: instant.nullable(),
    lastSuccess: instant.nullable(), nextTry: instant.nullable(), report: report.nullable(),
  }).strict().refine(({ today, period, report: r }) => {
    const month = today.slice(0, 7);
    if (period !== month + "-01") return false;
    return !r || (r.period === period && r.openCents > 0 && r.items.length + r.paidCount <= 1000 &&
      r.items.every(i => i.due.slice(0, 7) === month) &&
      r.items.reduce((sum, i) => sum + i.cents, 0) === r.openCents &&
      r.items.filter(i => i.supplier === null).length === r.missingSuppliers &&
      r.paidCents <= r.paidCount * 99999999999 && r.totalCents === r.openCents + r.paidCents);
  });
}

export const sorocabaPosition = monthlyPosition("sorocaba");
export const saltoPosition = monthlyPosition("salto_de_pirapora");
export type SaltoPosition = z.infer<typeof saltoPosition>;
export type SorocabaPosition = z.infer<typeof sorocabaPosition>;
export type SorocabaReport = NonNullable<SorocabaPosition["report"]>;
