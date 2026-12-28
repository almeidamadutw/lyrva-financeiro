import { z } from "zod";
import type { OpenBill } from "./payables-import.ts";

// Same limits as the beta position. An explicit settlement can clear the last bill.
const day = z.string().date().refine(d => d >= "1990-01-01" && d <= "2100-12-31");
const label = z.string().refine(s => !/\p{Cc}/u.test(s) && s.trim() !== "" && Array.from(s.trim()).length <= 120);
const id = label.refine(s => Array.from(s).length <= 100);
const cents = z.number().int().min(0).max(99999999999);
const bills = z.array(z.object({
  id, supplier: label, category: label, due: day, cents: cents.positive(),
  kind: z.enum(["fixed", "variable", "unknown"]),
  interestCents: cents.nullable(), penaltyCents: cents.nullable(),
}).strict()).max(1000);
const batch = z.object({ previous: bills, incoming: bills, settled: z.array(id).max(1000) });
const key = (value: string) => value.trim().normalize("NFC").toLowerCase();

function index(rows: OpenBill[]) {
  const result = new Map<string, OpenBill>();
  for (const row of rows) {
    const k = key(row.id);
    if (result.has(k)) throw Error("Há um ID de título repetido na posição.");
    result.set(k, row);
  }
  return result;
}

// The caller checks the unit and supplies only explicit paid/cancelled IDs.
// An omitted title stays open and is reported separately from confirmed matches.
export function reconcileSorocaba(
  previous: OpenBill[], incoming: OpenBill[], settled: string[], from: string, to: string,
) {
  if (!day.safeParse(from).success || !day.safeParse(to).success || from > to)
    throw Error("Período de vencimento inválido.");
  const parsed = batch.safeParse({ previous, incoming, settled });
  if (!parsed.success) throw Error("Confira os títulos, os saldos em centavos e o limite de 1.000 registros.");
  const items = index(parsed.data.previous);
  const open = index(parsed.data.incoming);
  const closed = new Set(parsed.data.settled.map(key));
  if (closed.size !== settled.length) throw Error("Há um ID repetido nas baixas.");
  const inRange = (bill: OpenBill) => bill.due >= from && bill.due <= to;
  const missing: string[] = [];
  let added = 0, changed = 0, removed = 0, unchanged = 0;

  for (const [k, old] of items) {
    if (!inRange(old)) {
      if (closed.has(k) || open.has(k)) throw Error("ID já usado por um título fora do período.");
    } else if (closed.has(k)) {
      items.delete(k);
      removed++;
    } else if (!open.has(k)) {
      missing.push(old.id);
    }
  }
  for (const [k, bill] of open) {
    if (!inRange(bill)) throw Error("Vencimento fora do período consultado.");
    if (closed.has(k)) throw Error("Um título consta em aberto e com baixa na mesma consulta.");
    const old = items.get(k);
    if (!old) {
      items.set(k, bill);
      added++;
      continue;
    }
    if (key(old.supplier) !== key(bill.supplier)) throw Error("O fornecedor mudou para um ID já utilizado.");
    if (old.cents === bill.cents && old.due === bill.due && old.category === bill.category &&
        old.kind === bill.kind && old.interestCents === bill.interestCents && old.penaltyCents === bill.penaltyCents) {
      unchanged++;
    } else {
      items.set(k, { ...bill, id: old.id, supplier: old.supplier });
      changed++;
    }
  }
  if (items.size > 1000) throw Error("A posição conciliada ultrapassa 1.000 títulos.");
  return { items: Array.from(items.values()), added, changed, removed, unchanged, missing };
}
