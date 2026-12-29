"use client";

import { useState, useSyncExternalStore } from "react";
import { AlertCircle, ArrowRight, Bot, CheckCircle2, Clock3, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getPayablesRobot } from "@/lib/supabase/client";
import { pilotSupplier, type Scenario } from "@/lib/supabase/payables-robot-beta";
import { PayablesSource } from "@/components/sorocaba-position";
import { spDay, type Code } from "@/lib/payables";

const card = "surface-card grid min-w-0 gap-4 rounded-[20px] p-4 @xl:p-5";
const row = "flex flex-wrap items-center justify-between gap-3";
const small = "text-[13px] leading-relaxed text-[#52695e]";
const field = "min-h-10 w-full min-w-0 rounded-xl border border-[#cddbd3] bg-white px-3 text-sm font-medium text-[#17392d]";
const scenarios: Record<Scenario,string> = {
  sequence:"Ciclo normal", missing:"Título ausente", duplicate:"Título duplicado",
  balance:"Arquivo sem saldo", unit:"Unidade incorreta", expired:"Sessão expirada",
};
const time = (at: number) => new Intl.DateTimeFormat("pt-BR", {
  timeZone:"America/Sao_Paulo", day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit", second:"2-digit",
}).format(at);

const names = { sorocaba: "Sorocaba", salto_de_pirapora: "Salto de Pirapora" };

function useRobot(code: Code) {
  const robot = getPayablesRobot(code);
  const state = useSyncExternalStore(robot.subscribe, robot.getSnapshot, robot.getSnapshot);
  return { robot, state, last:state.history[0] };
}

function RunButton({ code, scenario = "sequence" }: { code: Code; scenario?: Scenario }) {
  const { robot, state } = useRobot(code);
  return <Button className="rounded-xl" disabled={state.running} onClick={() => void robot.run(scenario)}>
    <RefreshCw className={state.running ? "animate-spin" : ""}/>
    {state.running ? "Conferindo…" : scenario === "sequence" ? "Sincronizar agora" : "Simular falha"}
  </Button>;
}

export function AutomationShortcut({ code, open }: { code: Code; open: () => void }) {
  const { state, last } = useRobot(code);
  return <section className={card}>
    <div className={row}>
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 font-semibold"><Bot className="size-5"/>Automação de {names[code]}</h3>
        <p role="status" className={small}>{state.running ? "Conferindo títulos…" :
          last ? last.message : "Teste o ciclo de uma conta fictícia sem importar uma planilha."}</p>
        {last && !last.counts && <p className="text-sm text-amber-800">Posição preservada. Agendamento pausado.</p>}
        {state.next && <p className={small}>Próxima execução em {time(state.next)}.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="rounded-xl" onClick={open}>Automações<ArrowRight/></Button>
        <RunButton code={code}/>
      </div>
    </div>
  </section>;
}

type Props = { unit: string; openBills: () => void; initialSimulation?: boolean };
export function PayablesAutomation({ unit, openBills, initialSimulation }: Props) {
  if (unit !== "sorocaba" && unit !== "salto" && unit !== "todas") return <section className={card}>
    <p role="alert" className={small}>Selecione uma unidade disponível no topo da tela.</p>
  </section>;
  const code = unit === "salto" ? "salto_de_pirapora" : "sorocaba";
  return <PayablesSource key={unit} code={code} allUnits={unit === "todas"} initialSimulation={initialSimulation}>
    <SimulatedAutomation code={code} openBills={openBills}/>
  </PayablesSource>;
}

function SimulatedAutomation({ code, openBills }: { code: Code; openBills: () => void }) {
  const { state, robot, last } = useRobot(code);
  const [scenario, setScenario] = useState<Scenario>("sequence");
  const step = state.month.slice(0,7) === spDay().slice(0,7) ? state.step : 0;
  const failed = last && !last.counts;
  const stats = [
    ["Último sucesso", state.lastSuccess ? time(state.lastSuccess) : "Ainda sem leitura"],
    ["Próxima execução", state.running ? "Em andamento" : state.next ? time(state.next) : "Pausada"],
    ["Período de vencimento", "Mês atual"],
  ];
  return <div className="@container grid min-w-0 gap-4 text-[#163a30]">
    <section className={card}>
      <div className={row}>
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#dff6e9] text-[#146348]"><Bot/></span>
          <div>
            <h2 className="font-display text-xl font-semibold tracking-tight">Contas a pagar · {names[code]}</h2>
            <p className={small}>Simulação de exportação do Clinicorp com dados fictícios.</p>
          </div>
        </div>
        <Button variant="outline" className="rounded-xl" onClick={openBills}>Ver contas em aberto<ArrowRight/></Button>
      </div>
      <dl className="grid gap-3 rounded-2xl bg-[#f2f7f4] p-4 @xl:grid-cols-3">
        {stats.map(([label,value]) => <div key={label}><dt className={small}>{label}</dt>
          <dd className="mt-0.5 font-semibold tabular-nums">{value}</dd></div>)}
      </dl>
      <div className="grid min-w-0 items-end gap-3 @2xl:grid-cols-[1fr_1fr_auto]">
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">Frequência
          <select className={field} value={state.minutes} disabled={state.running}
            onChange={e => robot.schedule(Number(e.target.value))}>
            <option value={0}>Pausada</option><option value={1}>A cada minuto · teste</option>
            <option value={15}>A cada 15 minutos</option><option value={60}>A cada hora</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">Cenário manual
          <select className={field} value={scenario} disabled={state.running}
            onChange={e => setScenario(e.target.value as Scenario)}>
            {Object.entries(scenarios).map(([key,text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </label>
        <RunButton code={code} scenario={scenario}/>
      </div>
      <div className={"flex items-start gap-2 " + small}><Clock3 className="mt-0.5 size-4 shrink-0"/>
        <p>O ciclo normal roda com o beta aberto, no horário de São Paulo. A simulação pausa se houver uma falha ou se você trocar de unidade.
          Recarregar a página reinicia o teste.</p></div>
      <div role="status" aria-live="polite">
        {failed && !state.running ? <div className="flex items-start gap-2 rounded-xl bg-[#fff4d9] p-3 text-sm text-[#774415]">
          <AlertCircle className="mt-0.5 size-4 shrink-0"/><p><strong>Posição preservada.</strong> {last.message} Agendamento pausado.</p>
        </div> : <div className="grid gap-2 rounded-xl border border-[#deebe3] p-3 text-sm">
          <p><strong>{pilotSupplier(code)}</strong> · {state.running ? "Validando o relatório…" :
            ["A próxima leitura inclui a conta.","A próxima leitura registra o pagamento parcial.",
             "A próxima leitura confirma a quitação.","Ciclo concluído. Uma nova leitura confere a mesma posição."][step]}</p>
          <ol className="flex flex-wrap gap-x-5 gap-y-2">
            {["Em aberto · R$ 2.000","Parcial · R$ 1.500","Quitada · R$ 0"].map((label,i) =>
              <li key={i} className={"flex items-center gap-1.5 " + (i<step ? "font-semibold text-[#146348]" : "text-[#52695e]")}>
                {i<step ? <CheckCircle2 className="size-4" aria-label="Concluída"/> :
                  <span className="grid size-5 place-items-center rounded-full bg-[#eaf2ee] text-xs">{i+1}</span>}{label}
              </li>)}
          </ol>
        </div>}
      </div>
    </section>
    <section className={card}>
      <div className={row}><h2 className="font-display text-lg font-semibold">Histórico de execuções</h2>
        <span className={small}>Últimas 10 tentativas desta sessão</span></div>
      {!last ? <p className={small}>Inicie uma sincronização ou escolha a frequência para acompanhar as leituras aqui.</p> :
        <ol className="divide-y divide-[#dfebe4]">{state.history.map(({ at, message, automatic, counts },i) =>
          <li className="grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0 @xl:grid-cols-[160px_1fr]" key={at+"-"+i}>
            <div className="text-sm"><span className="font-semibold tabular-nums">{time(at)}</span>
              <p className={small}>{automatic ? "Agendada" : "Manual"}</p></div>
            <div className="text-sm"><p className={counts ? "font-medium" : "font-medium text-amber-800"}>
              {counts ? message : "Bloqueada · "+message}</p>
              <p className={small}>{counts ? "Inclusões "+counts.added+" · Alterações "+counts.changed+" · Baixas "+counts.removed+" · Sem mudança "+counts.unchanged :
                "Nenhuma alteração aplicada."}</p>
            </div>
          </li>)}</ol>}
    </section>
  </div>;
}
