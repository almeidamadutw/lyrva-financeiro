"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BellRing, LoaderCircle, RefreshCw, ShieldOff } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { TEMPLATE_BODY } from "@/supabase/functions/whatsapp-reminder-template-check/template";

type ReminderRow = {
  taskId: number;
  taskStatus: "pending" | "in_progress";
  unitName: string;
  patientName: string;
  payer: ReminderPayer | null;
  dueDate: string;
  amount: number;
  selected: boolean;
};

type ReminderPayer = {
  task_id: number;
  payer_first_name: string;
  payer_phone_last4: string;
};

type ReminderException = {
  id: number;
  full_name: string;
  reminder_opt_out_reason: string | null;
};

type WhatsAppReadiness = {
  code: string;
  name: string;
  connectionStatus: string;
  phoneConfigured: boolean;
  wabaConfigured: boolean;
  templateName: string;
  templateApproved: boolean;
  canTest: boolean;
};

type ReminderPreflight = {
  available: boolean;
  reason?: string;
  totalTasks: number;
  eligiblePreview: number;
  missingPhone: number;
  sourceUnverified: number;
  excluded: number;
  wrongDay: number;
  alreadyApproved: number;
};

const MANUAL_REMINDER_EXCEPTION_REASON = "Exceção definida ao desmarcar na lista de lembrete";

const money = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);

const dateLabel = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

const dayKey = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

function nextDay(iso: string) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function PaymentReminderReview({ unit }: { unit: string }) {
  const [date, setDate] = useState(dayKey());
  const [rows, setRows] = useState<ReminderRow[]>([]);
  const [exceptions, setExceptions] = useState<ReminderException[]>([]);
  const [loading, setLoading] = useState(true);
  const [readiness, setReadiness] = useState<WhatsAppReadiness[]>([]);
  const [readinessError, setReadinessError] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<ReminderPreflight | null>(null);
  const requestVersion = useRef(0);

  const load = useCallback(
    async (silent = false) => {
      const version = ++requestVersion.current;
      if (!date) {
        setRows([]);
        setPreflight(null);
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);

      try {
        const supabase = getSupabaseBrowserClient();
        const start = `${date}T00:00:00-03:00`;
        const end = `${nextDay(date)}T00:00:00-03:00`;
        const code = unit === "salto" ? "salto_de_pirapora" : unit === "todas" ? null : "sorocaba";

        let query = supabase
          .from("financial_tasks")
          .select("id,unit_id,patient_id,installment_id,due_at,status")
          .eq("kind", "payment_reminder")
          .in("status", ["pending", "in_progress"])
          .gte("due_at", start)
          .lt("due_at", end)
          .order("due_at", { ascending: true });

        if (code) {
          const unitResult = await supabase.from("units").select("id").eq("code", code).maybeSingle();
          if (unitResult.error) throw unitResult.error;
          query = query.eq("unit_id", unitResult.data ? Number((unitResult.data as { id: number }).id) : -1);
        }

        const taskResult = await query;
        if (taskResult.error) throw taskResult.error;

        const tasks = (taskResult.data ?? []) as unknown as Array<{
          id: number;
          unit_id: number;
          patient_id: number;
          installment_id: number;
          status: "pending" | "in_progress";
        }>;

        const patientIds = [...new Set(tasks.map((item) => item.patient_id).filter(Boolean))];
        const installmentIds = [...new Set(tasks.map((item) => item.installment_id).filter(Boolean))];
        const unitIds = [...new Set(tasks.map((item) => item.unit_id).filter(Boolean))];

        const [patientResult, installmentResult, unitResult, exceptionResult, payerResult, preflightResult] = await Promise.all([
          patientIds.length
            ? (supabase as any)
                .from("patients")
                .select("id,full_name,reminder_opt_out,settled_at")
                .in("id", patientIds)
            : Promise.resolve({ data: [], error: null }),
          installmentIds.length
            ? supabase
                .from("installments")
                .select("id,due_date,expected_amount")
                .in("id", installmentIds)
                .eq("due_date", date)
            : Promise.resolve({ data: [], error: null }),
          unitIds.length
            ? supabase.from("units").select("id,code,name").in("id", unitIds)
            : Promise.resolve({ data: [], error: null }),
          (supabase as any)
            .from("patients")
            .select("id,full_name,reminder_opt_out_reason")
            .eq("reminder_opt_out", true)
            .eq("reminder_opt_out_reason", MANUAL_REMINDER_EXCEPTION_REASON)
            .order("full_name"),
          tasks.length
            ? (supabase as any).rpc("get_boleto_reminder_payers", { p_day: date, p_task_ids: tasks.map(task => task.id) })
            : Promise.resolve({ data: [], error: null }),
          (supabase as any).rpc("get_boleto_reminder_preflight", { p_day: date, p_unit_code: code }),
        ]);

        if (version !== requestVersion.current) return;
        const firstError = patientResult.error ?? installmentResult.error ?? unitResult.error ?? exceptionResult.error ?? payerResult.error;
        if (firstError) throw firstError;

        const patients = new Map(((patientResult.data ?? []) as any[]).map((item) => [Number(item.id), item]));
        const installments = new Map(((installmentResult.data ?? []) as any[]).map((item) => [Number(item.id), item]));
        const units = new Map(((unitResult.data ?? []) as any[]).map((item) => [Number(item.id), item]));
        const payers = new Map(((payerResult.data ?? []) as ReminderPayer[]).map((payer) => [Number(payer.task_id), payer]));

        setRows(
          tasks.flatMap((task) => {
            const patient = patients.get(task.patient_id);
            const installment = installments.get(task.installment_id);
            const taskUnit = units.get(task.unit_id);
            const payer = payers.get(task.id) ?? null;

            if (!patient || !installment || !taskUnit || patient.settled_at || patient.reminder_opt_out) return [];

            return [
              {
                taskId: task.id,
                taskStatus: task.status,
                unitName: taskUnit.name,
                patientName: patient.full_name,
                payer,
                dueDate: installment.due_date,
                amount: Number(installment.expected_amount ?? 0),
                selected: task.status === "pending" && payer !== null,
              },
            ];
          }),
        );

        setExceptions((exceptionResult.data ?? []) as ReminderException[]);
        setPreflight(preflightResult.error ? null : preflightResult.data);
      } catch (error) {
        if (version !== requestVersion.current) return;
        setRows([]);
        setPreflight(null);
        toast.error("Não foi possível preparar os lembretes", {
          description: error instanceof Error ? error.message : "Tente novamente.",
        });
      } finally {
        if (version === requestVersion.current) setLoading(false);
      }
    },
    [date, unit],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refresh = () => {
      void load(true);
    };
    const interval = window.setInterval(refresh, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refresh);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refresh);
    };
  }, [load]);

  useEffect(() => {
    let active = true;
    const code = unit === "salto" ? "salto_de_pirapora" : unit === "todas" ? null : unit;
    void (getSupabaseBrowserClient() as any)
      .rpc("get_whatsapp_reminder_readiness", { p_unit_code: code })
      .then(({ data, error }: { data: WhatsAppReadiness[] | null; error: { message: string } | null }) => {
        if (!active) return;
        if (error) {
          setReadiness([]);
          setReadinessError("Não foi possível verificar as conexões de WhatsApp.");
        } else {
          setReadiness(data ?? []);
          setReadinessError(null);
        }
      })
      .catch(() => {
        if (active) setReadinessError("Falha ao verificar as conexões de WhatsApp.");
      });
    return () => { active = false; };
  }, [unit]);

  const selected = rows.filter((row) => row.taskStatus === "pending" && row.selected);
  const approvedCount = rows.filter((row) => row.taskStatus === "in_progress").length;
  const total = useMemo(() => selected.reduce((sum, row) => sum + row.amount, 0), [selected]);
  const sample = selected[0] ?? rows.find((row) => row.payer);
  const sampleName = sample?.payer?.payer_first_name ?? "Responsável";
  const [reminderGreeting, reminderClosing] = TEMPLATE_BODY.replace("{{1}}", () => sampleName).split("\n\n");

  const toggle = (taskId: number, checked: boolean) => {
    setRows((current) => current.map((row) => (
      row.taskId === taskId && row.taskStatus === "pending" && row.payer ? { ...row, selected: checked } : row
    )));
  };

  const restore = async (patientId: number) => {
    const supabase = getSupabaseBrowserClient();
    const result = await (supabase as any)
      .from("patients")
      .update({
        reminder_opt_out: false,
        reminder_opt_out_reason: null,
        reminder_opt_out_at: null,
        reminder_opt_out_by: null,
      })
      .eq("id", patientId);

    if (result.error) {
      toast.error("Não foi possível remover a exceção", { description: result.error.message });
      return;
    }

    toast.success("Paciente liberado para os próximos lembretes.");
    await load();
  };

  return (
    <div className="space-y-5">
      <section className="surface-card rounded-[24px] p-5 md:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-4">
            <div className="grid size-12 place-items-center rounded-2xl bg-[#e4f8ee] text-[#00884a]">
              <BellRing className="size-5" />
            </div>
            <div>
              <p className="eyebrow">ETAPA 1 · SIMULAÇÃO SEM ENVIO</p>
              <h2 className="font-display mt-2 text-2xl font-semibold text-[#192820]">Lembretes de boleto</h2>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-[#718078]">
                Prepare e confira os boletos que vencem na data selecionada. O lembrete é para o próprio dia do vencimento e o envio permanece bloqueado nesta simulação. Marcar e desmarcar não modifica os cadastros.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="w-40" />
            <Button variant="outline" size="icon" onClick={() => void load()} aria-label="Atualizar lembretes">
              <RefreshCw />
            </Button>
          </div>
        </div>
      </section>

      <section className="surface-card rounded-[24px] p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#192820]">Situação da API do WhatsApp</h3>
            <p className="mt-1 text-sm text-[#718078]">Confira o vínculo e a aprovação do modelo de cada unidade.</p>
          </div>
          <span className="rounded-full bg-[#fff4df] px-3 py-1 text-xs font-semibold text-[#946614]">Simulação · nenhum envio</span>
        </div>
        {readinessError && <p role="status" className="mt-3 text-sm text-[#a05a48]">{readinessError}</p>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {readiness.map((item) => (
            <article key={item.code} className="rounded-2xl border border-[#e1e7e1] bg-[#fafbf9] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[#243b2e]">{item.name}</p>
                <span className={`rounded-full px-2 py-1 text-xs font-semibold ${item.canTest ? "bg-[#e7f7ee] text-[#26734f]" : "bg-[#fff1d8] text-[#946614]"}`}>
                  {item.canTest ? "Conexão pronta para teste" : item.phoneConfigured && item.wabaConfigured ? "Vínculo em homologação" : "Aguardando conexão"}
                </span>
              </div>
              <p className="mt-2 text-xs leading-5 text-[#718078]">
                Número na Cloud API: {item.phoneConfigured ? "configurado" : "pendente"} · WABA: {item.wabaConfigured ? "configurado" : "pendente"}
              </p>
              <p className="mt-1 text-xs leading-5 text-[#718078]">
                Modelo {item.templateName}: {item.templateApproved ? "aprovado" : "ainda não confirmado"}
              </p>
            </article>
          ))}
          {!readiness.length && !readinessError && <p className="text-sm text-[#718078]">Verificando unidades disponíveis...</p>}
        </div>
        <p className="mt-3 text-xs leading-5 text-[#718078]">
          O lembrete é para o responsável pelo pagamento. Valor, parcela e boleto ficam para o atendimento quando ele solicitar.
        </p>
      </section>

      <section className="surface-card rounded-[24px] p-5 md:p-6">
        <p className="eyebrow">PRÉVIA DO TEXTO · ENVIO BLOQUEADO</p>
        <h3 className="font-display mt-2 text-lg font-semibold text-[#192820]">Lembrete no dia do vencimento</h3>
        <div className="mt-3 max-w-2xl space-y-3 rounded-2xl border border-[#d8e8dc] bg-[#f2f9f4] p-4 text-sm leading-7 text-[#2c4636]">
          <p>{reminderGreeting}</p>
          <p><strong>{reminderClosing.slice(1, -1)}</strong></p>
        </div>
        <p className="mt-3 text-xs text-[#718078]">O modelo aprovado também inclui uma imagem no cabeçalho.</p>
      </section>

      <section className="surface-card rounded-[24px] p-5 md:p-6">
        <h3 className="font-display text-lg font-semibold text-[#192820]">Pré-conferência automática</h3>
        <p className="mt-1 text-sm leading-6 text-[#718078]">
          O banco confere o vencimento, se o boleto está aberto no Clinicorp e se há contato válido do responsável pelo pagamento.
        </p>
        {preflight?.available ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl bg-[#edf8f1] p-4"><p className="text-xs text-[#477257]">Aptos tecnicamente para prévia</p><p className="mt-1 text-2xl font-semibold text-[#1d4930]">{preflight.eligiblePreview}</p></div>
            <div className="rounded-2xl bg-[#faf5e9] p-4"><p className="text-xs text-[#806637]">Sem contato válido do responsável</p><p className="mt-1 text-2xl font-semibold text-[#806637]">{preflight.missingPhone}</p></div>
            <div className="rounded-2xl bg-[#faf5e9] p-4"><p className="text-xs text-[#806637]">Sem confirmação recente da fonte</p><p className="mt-1 text-2xl font-semibold text-[#806637]">{preflight.sourceUnverified}</p></div>
            <div className="rounded-2xl bg-[#f5f6f3] p-4"><p className="text-xs text-[#69796e]">Bloqueados por exceção ou quitação</p><p className="mt-1 text-2xl font-semibold text-[#53665a]">{preflight.excluded}</p></div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-[#88734f]">{preflight?.reason ?? "Aguardando conferência do banco..."}</p>
        )}
        <p className="mt-3 text-xs text-[#718078]">Ser apto nesta prévia não autoriza o disparo: o consentimento para WhatsApp, a integração e a aprovação do modelo ainda precisam ser confirmados.</p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric value={rows.length} label="Na lista" />
        <Metric value={selected.length} label="Selecionados" />
        <Metric value={approvedCount} label="Aprovados" />
        <Metric value={money(total)} label="Valor selecionado" />
      </section>

      <section className="surface-card overflow-hidden rounded-[24px]">
        <div className="flex flex-col gap-3 border-b border-[#e7ebe7] p-5 sm:flex-row sm:items-center sm:justify-between md:px-6">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#192820]">Prévia dos vencimentos de {date ? dateLabel(date) : "uma data selecionada"}</h3>
            <p className="mt-1 text-sm text-[#718078]">
              A simulação mostra o responsável informado no boleto. Só os contatos confirmados podem ser selecionados.
            </p>
          </div>
          <Button disabled className="rounded-xl">
            <ShieldOff /> Envio bloqueado · simulação
          </Button>
        </div>

        {loading ? (
          <div className="grid min-h-56 place-items-center">
            <LoaderCircle className="animate-spin" />
          </div>
        ) : rows.length ? (
          <Table>
            <TableHeader>
              <TableRow className="bg-[#fafbf8]">
                <TableHead className="w-14 pl-6">Simular</TableHead>
                <TableHead>Paciente</TableHead>
                <TableHead>Unidade</TableHead>
                <TableHead>Vencimento</TableHead>
                <TableHead>Valor</TableHead>
                <TableHead>Responsável pelo pagamento</TableHead>
                <TableHead>Situação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const approved = row.taskStatus === "in_progress";
                return (
                  <TableRow key={row.taskId}>
                    <TableCell className="pl-6">
                      <input
                        aria-label={row.payer ? `Simular lembrete para ${row.payer.payer_first_name}` : "Contato do responsável não confirmado"}
                        type="checkbox"
                        checked={!approved && row.selected}
                        disabled={approved || !row.payer}
                        onChange={(event) => toggle(row.taskId, event.target.checked)}
                        className="size-4 accent-[#00BF63] disabled:cursor-not-allowed disabled:opacity-40"
                      />
                    </TableCell>
                    <TableCell className="font-medium">{row.patientName}</TableCell>
                    <TableCell>{row.unitName}</TableCell>
                    <TableCell>{dateLabel(row.dueDate)}</TableCell>
                    <TableCell className="font-semibold">{money(row.amount)}</TableCell>
                    <TableCell>
                      {row.payer ? (
                        <div>
                          <p className="font-medium">{row.payer.payer_first_name}</p>
                          <p className="text-xs text-[#718078]">WhatsApp final {row.payer.payer_phone_last4}</p>
                        </div>
                      ) : <span className="text-[#a05a48]">Contato não confirmado</span>}
                    </TableCell>
                    <TableCell>
                      {approved ? (
                        <span className="inline-flex rounded-full bg-[#e7f7ee] px-2.5 py-1 text-xs font-semibold text-[#26734f]">
                          Aprovado · aguardando envio
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full bg-[#f4f5f2] px-2.5 py-1 text-xs font-semibold text-[#66736b]">
                          Aguardando liberação da API
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <div className="grid min-h-44 place-items-center text-sm text-[#7d8982]">Nenhum lembrete nesta data.</div>
        )}
      </section>

      <section className="surface-card overflow-hidden rounded-[24px]">
        <div className="border-b border-[#e7ebe7] p-5 md:px-6">
          <div className="flex items-center gap-3">
            <ShieldOff className="size-5 text-[#a05a48]" />
            <div>
              <h3 className="font-display text-lg font-semibold text-[#192820]">Exceções permanentes</h3>
              <p className="mt-1 text-sm text-[#718078]">Exceções existentes continuam preservadas. Na simulação, desmarcar alguém não cria novas exceções.</p>
            </div>
          </div>
        </div>

        {exceptions.length ? (
          <div className="divide-y divide-[#edf0ed]">
            {exceptions.map((patient) => (
              <div key={patient.id} className="flex items-center justify-between gap-4 px-5 py-4 md:px-6">
                <div>
                  <p className="font-medium">{patient.full_name}</p>
                  <p className="mt-1 text-xs text-[#87928c]">{patient.reminder_opt_out_reason || "Exceção de lembrete"}</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => void restore(patient.id)}>
                  Remover exceção
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-6 text-sm text-[#7d8982]">Nenhuma exceção cadastrada.</div>
        )}
      </section>
    </div>
  );
}

function Metric({ value, label }: { value: string | number; label: string }) {
  return (
    <article className="surface-card rounded-[22px] p-5">
      <p className="font-display text-3xl font-semibold text-[#192820]">{value}</p>
      <p className="mt-2 text-sm text-[#718078]">{label}</p>
    </article>
  );
}
