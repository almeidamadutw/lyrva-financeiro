import { z } from "zod";

export const directions = {
  receive: "Paciente paga à clínica",
  refund: "Clínica estorna ao paciente",
  none: "Sem valor a acertar",
} as const;
const day = z.string().date();
export const installmentSchema = z.object({
  cents: z.number().int().positive(),
  due_on: day.nullable(),
  paid: z.boolean(),
  paid_on: day.nullable(),
});
export const terminationSchema = z.object({
  id: z.string().uuid(),
  unit_id: z.number().int().positive(),
  patient_name: z.string().trim().min(1).max(250),
  reason: z.string().trim().min(1).max(4000),
  cancelled_on: day,
  signed: z.boolean(),
  signed_on: day.nullable(),
  direction: z.enum(["receive", "refund", "none"]),
  total_cents: z.number().int().nonnegative().max(2147483647),
  method: z.string().trim().min(1).max(100).nullable(),
  parts: z.array(installmentSchema).max(360),
  revision: z.number().int().nonnegative(),
}).refine(row => (row.signed || !row.signed_on) && row.parts.every(part => part.paid || !part.paid_on)
  && row.parts.reduce((sum, part) => sum + part.cents, 0) === row.total_cents
  && (row.direction === "none" ? !row.parts.length && !row.method : row.parts.length > 0 && !!row.method));

export const terminationListSchema = z.object({
  units: z.array(z.object({ id: z.number(), code: z.string(), name: z.string() })).min(1),
  rows: z.array(terminationSchema),
});
export type Termination = z.infer<typeof terminationSchema>;
export type Installment = z.infer<typeof installmentSchema>;
export type TerminationList = z.infer<typeof terminationListSchema>;

export function monthlyDue(first: string, offset: number) {
  if (!first || !day.safeParse(first).success) return null;
  const [year, month, date] = first.split("-").map(Number);
  const due = new Date(Date.UTC(year, month + offset, 0));
  due.setUTCDate(Math.min(date, due.getUTCDate()));
  return due.toISOString().slice(0, 10);
}

export function splitAmount(total: number, count: number) {
  if (!Number.isSafeInteger(total) || !Number.isInteger(count) || count < 1 || count > 360 || count > total) return [];
  return Array.from({ length: count }, (_, index) => Math.floor(total / count) + Number(index < total % count));
}

export function progress(row: Termination, today: string) {
  const pending = row.parts.filter(part => !part.paid);
  const next = pending.map(part => part.due_on).filter((date): date is string => !!date).sort()[0];
  const balance = pending.reduce((sum, part) => sum + part.cents, 0);
  const paidCount = row.parts.length - pending.length;
  const overdue = Boolean(next && next < today);
  const complete = balance === 0 && row.signed;
  return { balance, paidCount, next, overdue, complete };
}

export function matchesTermination(row: Termination, today: string, search: string, direction: string, status: string) {
  const normalize = (s: string) => s.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!normalize(row.patient_name).includes(normalize(search)) || (direction && direction !== row.direction)) return false;
  const { paidCount, balance, overdue, complete } = progress(row, today);
  switch (status) {
    case "open": return !complete;
    case "unsigned": return !row.signed;
    case "pending": return balance > 0;
    case "partial": return balance > 0 && paidCount > 0;
    case "overdue": return overdue;
    case "paid": return row.parts.length > 0 && !balance;
    case "complete": return complete;
    default: return true;
  }
}
