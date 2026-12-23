import type { CollectionPortfolioRow } from "./supabase/database.types";

export type CollectionPortfolio = "one" | "multiple";

type PatientKey = { unitId: number; patientId: number };
type Balance = PatientKey & { amountCents: number | null; eligible: boolean };

export function patientKey(row: PatientKey) {
  return `${row.unitId}:${row.patientId}`;
}

// A baixa entre duas páginas pode mudar a carteira de um paciente.
// Nunca exiba um total definitivo com uma página faltando ou duplicada.
export function completePortfolio(rows: CollectionPortfolioRow[], portfolio: CollectionPortfolio) {
  const patients = new Map<string, { expected: number; seen: number }>();
  const titles = new Set<string>();
  for (const row of rows) {
    const count = Number(row.overdue_count);
    const key = `${row.unit_id}:${row.patient_id}`;
    const title = `${row.unit_id}:${row.installment_id}`;
    const patient = patients.get(key) ?? { expected: count, seen: 0 };
    if (titles.has(title) || patient.expected !== count || !Number.isSafeInteger(count)
      || (portfolio === "one" ? count !== 1 : count < 2)
      || ["paid", "closed"].includes(row.status)
      || ["paid", "cancelled", "refunded"].includes(row.installment_status ?? "")
      || !(Number(row.open_amount) > 0)) return false;
    titles.add(title);
    patient.seen++;
    patients.set(key, patient);
  }
  return Array.from(patients.values()).every(patient => patient.seen === patient.expected);
}

export function verifiedCents(row: Pick<CollectionPortfolioRow, "source_verified_at" | "open_amount">) {
  const cents = Math.round(Number(row.open_amount) * 100);
  return row.source_verified_at && Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function summarizePortfolio(rows: Balance[]) {
  const patients = new Set<string>();
  let cents = 0;
  let unverified = 0;
  let scheduled = 0;
  for (const row of rows) {
    patients.add(patientKey(row));
    if (row.amountCents === null) unverified++;
    else cents += row.amountCents;
    if (!row.eligible) scheduled++;
  }
  return { patients: patients.size, count: rows.length, cents, unverified, scheduled };
}

export function groupByPatient<T extends PatientKey>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = patientKey(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}
