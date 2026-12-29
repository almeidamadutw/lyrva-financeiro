import { payableSchema, spDay, type Code } from "../payables.ts";
import type { OpenBill } from "../payables-import.ts";
import { BillReportError } from "../payables-robot-source.ts";
import { readPilotExport, reportPeriod } from "../payables-robot.ts";
import { pilotSample, type createPayablesBeta } from "./payables-beta.ts";

export type Scenario = "sequence" | "missing" | "duplicate" | "balance" | "unit" | "expired";
type Counts = { added: number; changed: number; removed: number; unchanged: number };
type Attempt = { at: number; automatic: boolean; message: string; counts?: Counts };
type Snapshot = {
  running: boolean; minutes: number; next: number | null; lastSuccess: number | null;
  history: Attempt[]; successes: number; step: number; month: string;
};

export const pilotSupplier = (code: Code) => code === "salto_de_pirapora" ? "Dental Salto Beta" : "Dental Piloto Beta";

// Simulate an explicit balance and a stable installment ID. These fields
// are not supplied by the live three-report export.
async function simulate(source: OpenBill[], today: string, step: number, scenario: Scenario, code: Code) {
  const salto = code === "salto_de_pirapora";
  const name = salto ? "Salto de Pirapora" : "Sorocaba";
  const prefix = salto ? "SAL" : "SOR";
  if (scenario === "expired") throw new BillReportError("Sessão de teste expirada. Retome o ciclo normal para tentar de novo.");
  const XLSX = await import("xlsx");
  const period = reportPeriod(today);
  const headers = ["Unidade","ID da parcela","Fornecedor","Categoria","Vencimento",
    scenario === "balance" ? "Valor" : "Saldo em aberto","Tipo de custo","Juros","Multa","Situação"];
  const rows = source.filter(row => row.due >= period.from && row.due <= period.to)
    .map(row => [name,row.id,row.supplier,row.category,row.due,row.cents / 100,
      row.kind === "fixed" ? "Fixo" : row.kind === "variable" ? "Variável" : "",
      (row.interestCents ?? 0) / 100, (row.penaltyCents ?? 0) / 100,"Em aberto"]);
  // Keep at least one open example after a month rollover.
  if (!rows.length) rows.push([name,prefix+"-FIXO-"+period.from,"Aluguel Beta","Aluguel",period.to,800,"Fixo",0,0,"Em aberto"]);
  if (scenario === "missing") rows.shift();
  rows.push([name,prefix+"-PILOTO-"+period.from,pilotSupplier(code),"Materiais",period.to,
    step === 0 ? 2000 : step === 1 ? 1500 : 0,"Variável",0,0,
    step === 0 ? "Em aberto" : step === 1 ? "Parcialmente pago" : "Pago"]);
  if (scenario === "unit") rows[0][0] = salto ? "Sorocaba" : "Salto";
  if (scenario === "duplicate") rows.push(rows[0]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers,...rows]), name);
  const bytes = new Uint8Array(XLSX.write(book, { type:"array", bookType:"xlsx", compression:true }));
  return { ...period, bytes };
}

export function createPayablesRobotBeta(payables: ReturnType<typeof createPayablesBeta>, code: Code = "sorocaba") {
  let snapshot: Snapshot = {
    running:false, minutes:0, next:null, lastSuccess:null, history:[], successes:0, step:0, month:"",
  };
  const listeners = new Set<() => void>();
  const update = (changes: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...changes };
    listeners.forEach(fn => fn());
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let source: OpenBill[] | undefined;

  function schedule(minutes: number) {
    if (![0,1,15,60].includes(minutes)) return;
    clearTimeout(timer);
    if (minutes) timer = setTimeout(() => void run("sequence", true), minutes * 60000);
    update({ minutes, next:minutes ? Date.now() + minutes * 60000 : null });
  }
  function stop() {
    generation++;
    schedule(0);
    update({running:false});
  }
  function record(attempt: Attempt) {
    update({ running:false, history:[attempt,...snapshot.history].slice(0,10) });
  }
  async function run(scenario: Scenario = "sequence", automatic = false) {
    if (snapshot.running || (automatic && !snapshot.minutes)) return;
    const current = generation;
    const today = spDay();
    const { from: month } = reportPeriod(today);
    const step = snapshot.month === month ? snapshot.step : 0;
    const scope = { p_unit_code:code, p_month:month };
    clearTimeout(timer);
    update({ running:true, next:null });
    try {
      const before = payableSchema.parse(await payables(scope, today).json());
      const position = before.units[0]?.position;
      if (!position || before.units.length !== 1 || before.units[0].code !== scope.p_unit_code ||
          before.month !== month || before.today !== today) throw Error("scope");
      source ??= pilotSample(today, code);
      const report = await simulate(source, today, step, scenario, code);
      const { items, added, changed, removed, unchanged } = await readPilotExport(position.items, report, today, code);
      if (current !== generation) return;
      if (spDay() !== today) throw new BillReportError("O dia mudou durante a leitura. Tente novamente.");
      if (scenario !== "sequence") throw new BillReportError("Relatório de teste inconsistente. Confira os títulos.");
      const response = payables({ ...scope, p_change:{ action:"position", revision:position.revision, items } }, today, code === "salto_de_pirapora" ? "salto-robot" : "robot");
      if (response.status === 409) throw new BillReportError("A lista mudou durante a leitura. Atualize e tente novamente.");
      if (!response.ok) throw Error("save");
      const at = Date.now();
      const message = step === 0 ? pilotSupplier(code)+" entrou com R$ 2.000,00."
        : step === 1 ? "Pagamento parcial. Restam R$ 1.500,00."
        : step === 2 ? "Quitação confirmada. "+pilotSupplier(code)+" saiu da lista."
        : "Relatório conferido. Nenhuma mudança na lista.";
      update({ step:Math.min(3,step + 1), month, successes:snapshot.successes + 1, lastSuccess:at });
      record({ at, automatic, message, counts:{ added, changed, removed, unchanged } });
      schedule(snapshot.minutes);
    } catch (error) {
      if (current !== generation) return;
      schedule(0);
      record({ at:Date.now(), automatic, message:error instanceof BillReportError ? error.message
        : "Falha ao validar ou conciliar as contas. Confira o relatório e tente novamente." });
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    schedule, stop, run,
  };
}
