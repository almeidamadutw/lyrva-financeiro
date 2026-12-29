import { z } from "zod";
import type { OpenBill } from "./payables-import.ts";
import type { Code } from "./payables.ts";
import { BillReportError, parseRobotBatch } from "./payables-robot-source.ts";
import { reconcileSorocaba } from "./payables-reconciliation.ts";

export type PilotExport = { bytes: Uint8Array; from: string; to: string };
export type SorocabaExport = PilotExport;
export function reportPeriod(today: string) {
  if (!z.string().date().safeParse(today).success || today < "1990-01-01" || today > "2100-12-31") throw new BillReportError("Data de consulta inválida.");
  const from = today.slice(0,7) + "-01";
  const to = new Date(Date.UTC(+today.slice(0,4), +today.slice(5,7), 0)).toISOString().slice(0,10);
  return { from, to };
}
const key = (s:string) => s.trim().normalize("NFC").toLowerCase();

// Shared by the offline browser adapter and the support workspace. This step
// never writes a position. Keep the previous snapshot on incomplete coverage.
export async function readSorocabaExport(previous: OpenBill[], report: SorocabaExport, today: string) {
  return readPilotExport(previous, report, today, "sorocaba");
}

export async function readPilotExport(previous: OpenBill[], report: PilotExport, today: string, unit: Code) {
  const { from, to } = reportPeriod(today);
  if (report.from !== from || report.to !== to)
    throw new BillReportError("O relatório não cobre o mês atual inteiro.");
  if (!report.bytes.length || report.bytes.length > 2 * 1024 * 1024)
    throw new BillReportError("Relatório vazio ou acima de 2 MB.");
  const file = new File([new Uint8Array(report.bytes)], unit + ".xlsx");
  const { items, closed } = await parseRobotBatch(file, today, unit);
  const known = new Map(previous.map(item => [key(item.id), item]));
  for (const row of closed) {
    const old = known.get(key(row.id));
    if (row.due < from || row.due > to || (old && (key(old.supplier) !== key(row.supplier) || old.due !== row.due)))
      throw new BillReportError("O período, o fornecedor ou o vencimento da baixa não confere.");
  }
  const result = reconcileSorocaba(previous, items, closed.map(row => row.id), from, to);
  if (result.missing.length)
    throw new BillReportError(result.missing.length + " título(s) ausente(s) sem confirmação de baixa. Confira o relatório completo.");
  return result;
}
