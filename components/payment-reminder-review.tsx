"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BellRing, LoaderCircle, RefreshCw, ShieldOff } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { Database } from "@/lib/supabase/database.types";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { TEMPLATE_BODY } from "@/supabase/functions/whatsapp-reminder-template-check/template";

type PayerReview = Database["public"]["Functions"]["get_payment_reminder_payer_reviews"]["Returns"][number];

type ReminderRow = {
  taskId: number;
  taskStatus: string;
  dispatchStatus: string | null;
  metaBillingIssue: boolean;
  unitCode: string;
  unitName: string;
  patientName: string;
  payer: ReminderPayer | null;
  review: PayerReview | null;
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

type ReminderSchedule = {
  unit_code: string;
  enabled: boolean;
  starts_on: string | null;
  starts_at: string;
  ends_at: string;
};

type DispatchOverview = { task_id: number; status: string; meta_billing_issue?: boolean };

async function loadDispatchOverview(day: string, unitCode: string | null) {
  const client = getSupabaseBrowserClient();
  const args = { p_day: day, p_unit_code: unitCode };
  const result = await (client as any).rpc("get_payment_reminder_dispatch_overview_v2", args);
  // Permite atualizar a tela e o banco em momentos diferentes.
  if (result.error?.code === "PGRST202" || result.error?.code === "42883") {
    return (client as any).rpc("get_payment_reminder_dispatch_overview", args);
  }
  return result;
}

type PilotReport = {
  day: string;
  pilotTaskId: number | null;
  rows: { taskId: number; status: string }[];
  history: { task_id: number; status: string; payer_phone_last4: string; updated_at: string }[];
};

const MANUAL_REMINDER_EXCEPTION_REASON = "Exceção definida ao desmarcar na lista de lembrete";
const CLINICORP_REMINDER_EXCLUSION = "clinicorp_reminder_excluded";
const CLINICORP_PAYER_REVIEW = "clinicorp_payer_identity_review";
const REVIEW_APPROVED = "payer_review_approved";
const DISPATCH_STATUS_LABELS: Readonly<Record<string, string>> = {
  [CLINICORP_REMINDER_EXCLUSION]: "Excluído · Não mandar script",
  [CLINICORP_PAYER_REVIEW]: "Conferir pagador antes de enviar",
  [REVIEW_APPROVED]: "Aprovado · aguardando conferência do pagamento",
  clinicorp_review_expired: "Conferir pagador · pagamento sem confirmação nas últimas 12h",
  clinicorp_source_expired: "Sem confirmação nas últimas 12h · envio bloqueado",
  clinicorp_expired_readonly: "Sem confirmação nas últimas 12h · solicite atualização ao Financeiro",
  clinicorp_paid: "Pago · lembrete bloqueado",
  clinicorp_cancelled: "Cancelado · lembrete bloqueado",
  clinicorp_not_boleto: "Outra forma de pagamento · sem lembrete",
  submitting: "Aguardando resposta do WhatsApp",
  unconfirmed: "Tentativa sem confirmação",
  accepted: "Aceito pela Meta",
  sent: "Enviado · aguardando entrega",
  delivered: "Entregue",
  read: "Lido",
  rejected: "Recusado pela Meta",
  failed: "Falha de entrega",
};
const PILOT_STATUS_MESSAGES: Readonly<Record<string, string>> = {
  ready_preview: "Boleto em aberto e responsável confirmado no Clinicorp.",
  not_eligible: "Este boleto está fora dos critérios de envio para hoje.",
  source_unavailable: "Não foi possível confirmar o boleto no Clinicorp.",
  invalid_candidate: "Os dados do boleto estão incompletos.",
  clinicorp_unavailable: "O Clinicorp está indisponível para conferência.",
  clinicorp_rate_limited: "O Clinicorp está em pausa entre consultas. Aguarde e confira o boleto novamente.",
  clinicorp_paid: "O Clinicorp já confirmou o pagamento.",
  clinicorp_cancelled: "O Clinicorp retornou o boleto como cancelado.",
  clinicorp_not_boleto: "O Clinicorp retornou outra forma de pagamento.",
  clinicorp_missing: "O boleto não apareceu na consulta ao Clinicorp.",
  clinicorp_ambiguous: "O Clinicorp devolveu mais de um resultado para o boleto.",
  clinicorp_mismatch: "O Clinicorp retornou dados diferentes para o boleto.",
  clinicorp_unverified: "O Clinicorp devolveu dados insuficientes para confirmar o boleto.",
  clinicorp_payer_missing: "O Clinicorp não confirmou um contato válido para o responsável.",
  clinicorp_payer_changed: "O contato do responsável diverge dos dados da lista.",
  [CLINICORP_PAYER_REVIEW]: "Confira o pagador do boleto no Clinicorp antes de enviar o lembrete.",
  [CLINICORP_REMINDER_EXCLUSION]: "O Clinicorp marcou este boleto com “Não mandar script”.",
  payer_changed: "O contato do responsável diverge dos dados da lista.",
  source_check_expired: "A conferência do Clinicorp expirou. Confira o boleto novamente.",
  not_reserved: "A tentativa ficou bloqueada. Consulte o status antes de prosseguir.",
  reservation_unconfirmed: "O LYVRA ainda não confirmou o registro da tentativa. Consulte o status antes de prosseguir.",
  submitting: "Tentativa registrada. Aguardando resposta do WhatsApp.",
  unconfirmed: "Aguardando confirmação do WhatsApp. Consulte o status do lembrete.",
  accepted: "Aceito pela Meta. Aguardando confirmação de entrega.",
  sent: "O WhatsApp registrou o envio. A entrega ainda aguarda confirmação.",
  delivered: "Entrega confirmada pelo WhatsApp.",
  read: "Leitura confirmada pelo WhatsApp.",
  rejected: "O WhatsApp recusou a tentativa de envio.",
  failed: "O WhatsApp informou falha na entrega.",
};

const NO_SUBMISSION_STATUSES = new Set([
  "not_eligible", "source_unavailable", "invalid_candidate", "clinicorp_unavailable", "clinicorp_rate_limited",
  "clinicorp_paid", "clinicorp_cancelled", "clinicorp_not_boleto", "clinicorp_missing", "clinicorp_ambiguous",
  "clinicorp_mismatch", "clinicorp_unverified", "clinicorp_payer_missing", "clinicorp_payer_changed",
  "payer_changed", "source_check_expired", CLINICORP_REMINDER_EXCLUSION, CLINICORP_PAYER_REVIEW,
]);
const CLINICORP_MINIMUM_PAUSE_MS = 30_000;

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

function scheduleLabel(schedule: ReminderSchedule | undefined) {
  if (!schedule) return "Status da rotina automática indisponível";
  if (!schedule.enabled) return "Rotina automática desativada";
  const hours = `${schedule.starts_at.slice(0, 5)} às ${schedule.ends_at.slice(0, 5)}`;
  return schedule.starts_on && schedule.starts_on > dayKey()
    ? `Rotina programada para ${dateLabel(schedule.starts_on)}. Janela diária das ${hours}, horário de São Paulo.`
    : `Rotina automática ativa. Janela diária das ${hours}, horário de São Paulo.`;
}

function canSelectReminder(row: ReminderRow) {
  return row.taskStatus === "pending" && row.payer !== null && row.dispatchStatus === null;
}

export function PaymentReminderReview({ unit }: { unit: string }) {
  const [date, setDate] = useState(dayKey());
  const [rows, setRows] = useState<ReminderRow[]>([]);
  const [exceptions, setExceptions] = useState<ReminderException[]>([]);
  const [loading, setLoading] = useState(true);
  const [readiness, setReadiness] = useState<WhatsAppReadiness[]>([]);
  const [readinessError, setReadinessError] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<ReminderPreflight | null>(null);
  const [schedules, setSchedules] = useState<ReminderSchedule[]>([]);
  const [overviewUnavailable, setOverviewUnavailable] = useState(false);
  const [onlyPayerReview, setOnlyPayerReview] = useState(false);
  const [pilotHistoryTask, setPilotHistoryTask] = useState<number | null>(null);
  const requestVersion = useRef(0);
  const attemptedTasks = useRef(new Set<number>());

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
          .gte("due_at", start)
          .lt("due_at", end)
          .order("due_at", { ascending: true });

        if (code) {
          const unitResult = await supabase.from("units").select("id").eq("code", code).maybeSingle();
          if (unitResult.error) throw unitResult.error;
          query = query.eq("unit_id", unitResult.data ? Number((unitResult.data as { id: number }).id) : -1);
        }

        const [taskResult, overviewResult, scheduleResult, reviewResult] = await Promise.all([
          query,
          loadDispatchOverview(date, code),
          (supabase as any).rpc("get_payment_reminder_daily_schedule"),
          supabase.rpc("get_payment_reminder_payer_reviews", { p_day: date, p_unit_code: code }),
        ]);
        if (taskResult.error) throw taskResult.error;
        const overview = new Map(((overviewResult.data ?? []) as DispatchOverview[])
          .map(row => [Number(row.task_id), row]));

        const reviews = new Map((reviewResult.data ?? []).map(item => [Number(item.task_id), item]));

        const tasks = ((taskResult.data ?? []) as unknown as Array<{
          id: number;
          unit_id: number;
          patient_id: number;
          installment_id: number;
          status: string;
        }>).filter(task => task.status === "pending" || task.status === "in_progress" || overview.has(task.id));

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

        setRows(current => {
          const previousSelection = new Map(silent ? current.map(row => [row.taskId, row.selected]) : []);
          const previousStatuses = new Map(overviewResult.error ? current.map(row => [row.taskId, row.dispatchStatus]) : []);
          return tasks.flatMap((task) => {
            const patient = patients.get(task.patient_id);
            const installment = installments.get(task.installment_id);
            const taskUnit = units.get(task.unit_id);
            const dispatch = overview.get(task.id);
            const status = dispatch?.status ?? previousStatuses.get(task.id) ?? null;
            const review = !overviewResult.error && status === CLINICORP_PAYER_REVIEW ? reviews.get(task.id) ?? null : null;
            const dispatchStatus = review?.approved_at ? REVIEW_APPROVED : status;
            const payer = review ? {
              task_id: task.id,
              payer_first_name: review.patient_first_name,
              payer_phone_last4: review.patient_phone_last4,
            } : payers.get(task.id) ?? null;

            if (!patient || !installment || !taskUnit || (!dispatchStatus && (patient.settled_at || patient.reminder_opt_out))) return [];

            const row: ReminderRow = {
              taskId: task.id,
              taskStatus: task.status,
              dispatchStatus,
              metaBillingIssue: dispatch?.meta_billing_issue === true && (status === "failed" || status === "rejected"),
              unitCode: taskUnit.code,
              unitName: taskUnit.name,
              patientName: patient.full_name,
              payer,
              review,
              dueDate: installment.due_date,
              amount: Number(installment.expected_amount ?? 0),
              selected: false,
            };
            return [{ ...row, selected: canSelectReminder(row) && (previousSelection.get(task.id) ?? true) }];
          });
        });

        setExceptions((exceptionResult.data ?? []) as ReminderException[]);
        setPreflight(preflightResult.error ? null : preflightResult.data);
        setSchedules(scheduleResult.error ? [] : scheduleResult.data ?? []);
        setOverviewUnavailable(Boolean(overviewResult.error || reviewResult.error));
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

  const billingIssues = new Map<string, number>();
  for (const row of rows) {
    if (row.metaBillingIssue && row.dueDate === date &&
      (unit === "todas" || row.unitCode === (unit === "salto" ? "salto_de_pirapora" : unit))) {
      billingIssues.set(row.unitName, (billingIssues.get(row.unitName) ?? 0) + 1);
    }
  }
  const payerReview = rows.filter(row => row.dispatchStatus === CLINICORP_PAYER_REVIEW ||
    row.dispatchStatus === "clinicorp_review_expired");
  const visibleRows = onlyPayerReview ? payerReview : rows;
  const selected = visibleRows.filter(row => canSelectReminder(row) && row.selected);
  const approvedCount = rows.filter(row => row.dispatchStatus === REVIEW_APPROVED ||
    (row.taskStatus === "in_progress" && row.dispatchStatus === null)).length;
  const total = useMemo(() => selected.reduce((sum, row) => sum + row.amount, 0), [selected]);
  const sample = selected[0] ?? rows.find((row) => row.payer);
  const sampleName = sample?.payer?.payer_first_name ?? "Paciente";
  const [reminderGreeting, reminderClosing] = TEMPLATE_BODY.replace("{{1}}", () => sampleName).split("\n\n");
  const scheduleByUnit = new Map(schedules.map(schedule => [schedule.unit_code, schedule]));
  const pilotHistory = visibleRows.find(row => row.taskId === pilotHistoryTask && row.dispatchStatus !== CLINICORP_REMINDER_EXCLUSION);
  const selectedForPilot = selected.length === 1 ? selected[0] : pilotHistory;
  const pilotSelection = date === dayKey() ? selectedForPilot : null;

  const toggle = (taskId: number, checked: boolean) => {
    setRows((current) => current.map((row) => (
      row.taskId === taskId && canSelectReminder(row) ? { ...row, selected: checked } : row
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
              <h2 className="font-display text-2xl font-semibold text-[#192820]">Lembretes de boleto</h2>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-[#718078]">
                Confira os boletos que vencem na data selecionada. Para consultar o Clinicorp na hora, selecione um boleto que vence hoje.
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

      {!loading && billingIssues.size > 0 && (
        <section role="status" className="space-y-2 rounded-2xl border border-[#edcc9b] bg-[#fff6e7] p-5 text-sm leading-6 text-[#734a19]">
          <h3 className="font-semibold">Falha de pagamento na conta do WhatsApp Business · Meta 131042</h3>
          <p>Em {dateLabel(date)}, a Meta bloqueou o envio dos seguintes lembretes por um problema na cobrança da conta da clínica.</p>
          <ul className="list-inside list-disc">
            {Array.from(billingIssues, ([name, count]) => (
              <li key={name}>{name} · {count} {count === 1 ? "lembrete" : "lembretes"}</li>
            ))}
          </ul>
          <p>Peça ao responsável pela conta que confira a seção <strong>Cobrança e pagamentos</strong> da Meta.
            O LYVRA não reenvia esses lembretes automaticamente.</p>
        </section>
      )}

      <section className="surface-card rounded-[24px] p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#192820]">Situação da API do WhatsApp</h3>
            <p className="mt-1 text-sm text-[#718078]">Confira o vínculo e a aprovação do modelo de cada unidade.</p>
          </div>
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
              <p className="mt-2 border-t border-[#e1e7e1] pt-2 text-xs font-medium leading-5 text-[#52655a]">
                {scheduleLabel(scheduleByUnit.get(item.code))}
              </p>
            </article>
          ))}
          {!readiness.length && !readinessError && <p className="text-sm text-[#718078]">Verificando unidades disponíveis...</p>}
        </div>
        <p className="mt-3 text-xs leading-5 text-[#718078]">
          O lembrete prioriza o celular da ficha do paciente no Clinicorp. Só a falha de entrega 131026 permite uma tentativa no telefone do boleto, após confirmar que o pagador é o próprio paciente.
        </p>
      </section>

      <section className="surface-card rounded-[24px] p-5 md:p-6">
        <p className="eyebrow">PRÉVIA DO TEXTO</p>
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
          A cada 12 horas, o LYVRA solicita ao Clinicorp a revisão dos boletos de hoje e dos próximos dois dias.
          Antes de enviar, confere o pagamento novamente. Se houver baixa ou a consulta for inconclusiva, o envio fica bloqueado.
        </p>
        {preflight?.available ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl bg-[#edf8f1] p-4"><p className="text-xs text-[#477257]">Aptos tecnicamente para prévia</p><p className="mt-1 text-2xl font-semibold text-[#1d4930]">{preflight.eligiblePreview}</p></div>
            <div className="rounded-2xl bg-[#faf5e9] p-4"><p className="text-xs text-[#806637]">Sem celular confirmado na ficha</p><p className="mt-1 text-2xl font-semibold text-[#806637]">{preflight.missingPhone}</p></div>
            <div className="rounded-2xl bg-[#faf5e9] p-4"><p className="text-xs text-[#806637]">Sem confirmação recente da fonte</p><p className="mt-1 text-2xl font-semibold text-[#806637]">{preflight.sourceUnverified}</p></div>
            <div className="rounded-2xl bg-[#f5f6f3] p-4"><p className="text-xs text-[#69796e]">Fora da prévia manual</p><p className="mt-1 text-2xl font-semibold text-[#53665a]">{preflight.excluded}</p></div>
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
            <h3 className="font-display text-lg font-semibold text-[#192820]">Vencimentos de {date ? dateLabel(date) : "uma data selecionada"}</h3>
            <p className="mt-1 text-sm text-[#718078]">
              Selecione um boleto pendente com contato confirmado para conferir no Clinicorp.
            </p>
            {overviewUnavailable && (
              <p role="status" className="mt-1 text-xs text-[#a05a48]">Não foi possível atualizar os envios, as aprovações ou as exclusões. Atualize a lista.</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant={onlyPayerReview ? "secondary" : "outline"} aria-pressed={onlyPayerReview} onClick={() => setOnlyPayerReview(active => !active)}>
              Conferir pagador ({payerReview.length})
            </Button>
            {selected.length > 1 && (
              <Button variant="outline" onClick={() => setRows(current => current.map(row => ({ ...row, selected: false })))}>
                Desmarcar todos
              </Button>
            )}
          </div>
        </div>

        {onlyPayerReview && (
          <p className="border-b border-[#e7ebe7] bg-[#fafbf9] px-6 py-4 text-sm text-[#52655a]">
            Confira no Clinicorp quem paga cada boleto. O Financeiro pode aprovar o lembrete para o celular da ficha do paciente
            até o fim da janela de envio no dia do vencimento. Cada aprovação vale só para aquele boleto.
          </p>
        )}

        {!loading && pilotSelection && (
          <ReminderPilot
            key={`${date}:${pilotSelection.unitCode}:${pilotSelection.taskId}`}
            row={pilotSelection}
            date={date}
            attemptedTasks={attemptedTasks.current}
            onAttempt={setPilotHistoryTask}
          />
        )}

        {loading ? (
          <div className="grid min-h-56 place-items-center">
            <LoaderCircle className="animate-spin" />
          </div>
        ) : visibleRows.length ? (
          <Table>
            <TableHeader>
              <TableRow className="bg-[#fafbf8]">
                <TableHead className="w-14 pl-6">Simular</TableHead>
                <TableHead>Paciente</TableHead>
                <TableHead>Unidade</TableHead>
                <TableHead>Vencimento</TableHead>
                <TableHead>Valor</TableHead>
                <TableHead>Contato para lembrete</TableHead>
                <TableHead>Situação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.map((row) => {
                const selectable = canSelectReminder(row);
                const approved = row.taskStatus === "in_progress";
                const dispatchLabel = row.metaBillingIssue ? "Falha no pagamento da Meta · 131042"
                  : row.dispatchStatus && (DISPATCH_STATUS_LABELS[row.dispatchStatus] ?? "Tentativa registrada");
                const delivered = row.dispatchStatus === "delivered" || row.dispatchStatus === "read";
                const attention = row.dispatchStatus === CLINICORP_REMINDER_EXCLUSION || row.dispatchStatus === CLINICORP_PAYER_REVIEW ||
                  row.dispatchStatus === "failed" || row.dispatchStatus === "rejected" || row.dispatchStatus === "unconfirmed";
                return (
                  <TableRow key={row.taskId}>
                    <TableCell className="pl-6">
                      <input
                        aria-label={selectable ? `Simular lembrete para ${row.payer?.payer_first_name}` : dispatchLabel || "Lembrete fora da seleção"}
                        type="checkbox"
                        checked={selectable && row.selected}
                        disabled={!selectable}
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
                          {row.review && <p className="mt-1 max-w-52 text-xs whitespace-normal text-[#806637]">Pagador do boleto · {row.review.payer_name}</p>}
                        </div>
                      ) : <span className="text-[#a05a48]">{row.dispatchStatus === CLINICORP_PAYER_REVIEW ? "Em conferência" : "Contato não confirmado"}</span>}
                    </TableCell>
                    <TableCell>
                      {dispatchLabel ? (
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${delivered ? "bg-[#e7f7ee] text-[#26734f]" : attention ? "bg-[#fff1d8] text-[#946614]" : "bg-[#f4f5f2] text-[#66736b]"}`}>
                          {dispatchLabel}
                        </span>
                      ) : approved ? (
                        <span className="inline-flex rounded-full bg-[#e7f7ee] px-2.5 py-1 text-xs font-semibold text-[#26734f]">
                          Aprovado · aguardando envio
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full bg-[#f4f5f2] px-2.5 py-1 text-xs font-semibold text-[#66736b]">
                          Pendente de lembrete
                        </span>
                      )}
                      {(row.dispatchStatus === "clinicorp_source_expired" || row.dispatchStatus === "clinicorp_review_expired") && (
                        <PaymentRefresh row={row} />
                      )}
                      {row.dispatchStatus === CLINICORP_PAYER_REVIEW && (
                        row.review ? (
                          <PayerApprovalDialog
                            key={row.review.review_key}
                            row={row}
                            review={row.review}
                            onRefresh={() => load(true)}
                          />
                        ) : (
                          <p className="mt-1 max-w-56 text-xs whitespace-normal text-[#806637]">
                            Aprovação indisponível. Confira o prazo, o contato, a atualização do boleto e seu acesso ao Financeiro.
                          </p>
                        )
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <div className="grid min-h-44 place-items-center text-sm text-[#7d8982]">
            {onlyPayerReview ? "Nenhum pagador para conferir nesta data." : "Nenhum lembrete nesta data."}
          </div>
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

function PaymentRefresh({ row }: { row: ReminderRow }) {
  const [busy, setBusy] = useState(false);
  const requestRefresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc("request_reminder_payment_refresh", {
        p_task_id: row.taskId, p_unit_code: row.unitCode, p_day: row.dueDate,
      });
      if (error) throw error;
      if (data) toast.success("Consulta solicitada. A lista se atualiza a cada minuto.");
      else toast.info("Confira a lista em instantes. A consulta já pode estar na fila ou o boleto pode ter mudado.");
    } catch {
      toast.error("Não foi possível confirmar a solicitação de atualização.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void requestRefresh()}>
        {busy && <LoaderCircle className="animate-spin" />} Atualizar pagamento no LYVRA
      </Button>
      <p className="mt-1 max-w-64 text-xs whitespace-normal text-[#52655a]">
        Só consulta o Clinicorp. Se o boleto estiver em aberto e já autorizado, a rotina automática poderá prosseguir.
      </p>
    </div>
  );
}

function PayerApprovalDialog({ row, review, onRefresh }: {
  row: ReminderRow;
  review: PayerReview;
  onRefresh: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const approve = async () => {
    if (busy || !confirmed) return;
    setBusy(true);
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc("approve_payment_reminder_payer", {
        p_task_id: row.taskId, p_unit_code: row.unitCode, p_day: row.dueDate,
        p_review_key: review.review_key, p_consent: confirmed,
      });
      if (error) throw error;
      if (data === true) toast.success("Aprovado. O LYVRA vai conferir o pagamento antes do envio automático.");
      else toast.warning("Aprovação não registrada. Confira o prazo e os dados atualizados do boleto.");
    } catch {
      toast.error("Não foi possível confirmar a aprovação. Confira a situação na lista antes de tentar novamente.");
    } finally {
      setOpen(false);
      setConfirmed(false);
      await onRefresh();
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={value => {
      if (busy) return;
      setConfirmed(false);
      setOpen(value);
    }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" className="mt-2 flex" disabled={busy}>Aprovar envio automático</Button>
      </DialogTrigger>
      <DialogContent showCloseButton={!busy} className="max-h-[90dvh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Confirmar o pagador do boleto</DialogTitle>
          <DialogDescription>{row.unitName} · {dateLabel(row.dueDate)} · {money(row.amount)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1 rounded-xl bg-[#f5f6f3] p-4 text-sm">
          <p>Paciente · <strong>{row.patientName}</strong></p>
          <p>Pagador no Clinicorp · <strong>{review.payer_name}</strong></p>
          <p>Destino · <strong>celular do paciente, final {review.patient_phone_last4}</strong></p>
        </div>
        <p className="text-sm">
          A aprovação vale apenas para este boleto. A rotina poderá enviar a mensagem no dia do vencimento
          após confirmar que o boleto segue em aberto. Se os dados mudarem, será preciso conferir novamente.
        </p>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 accent-[#00884a]" disabled={busy}
            checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          Conferi o pagador e confirmei a autorização para enviar o lembrete por WhatsApp ao celular do paciente indicado acima.
        </label>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
          <Button type="button" disabled={busy || !confirmed} onClick={() => void approve()}>
            {busy && <LoaderCircle className="animate-spin" />} Confirmar aprovação
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReminderPilot({ row, date, attemptedTasks, onAttempt }: {
  row: ReminderRow;
  date: string;
  attemptedTasks: Set<number>;
  onAttempt(taskId: number): void;
}) {
  const [report, setReport] = useState<PilotReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sendAfter, setSendAfter] = useState(0);
  const [history, ...earlierAttempts] = report?.history.filter(item => item.task_id === row.taskId) ?? [];
  const checkedStatus = report?.rows.find(item => item.taskId === row.taskId)?.status;
  const attempted = attemptedTasks.has(row.taskId) || Boolean(history ?? row.dispatchStatus);
  const maySend = !attempted && checkedStatus === "ready_preview" && report?.pilotTaskId === row.taskId;
  const displayedStatus = history?.status ?? row.dispatchStatus ?? checkedStatus;

  useEffect(() => {
    if (!sendAfter) return;
    const timer = window.setTimeout(() => setSendAfter(0), Math.max(sendAfter - Date.now(), 0));
    return () => window.clearTimeout(timer);
  }, [sendAfter]);

  const execute = async (mode: "simulate" | "send") => {
    if (busy || (mode === "send" && (!maySend || !confirmed || sendAfter > Date.now() || attemptedTasks.has(row.taskId)))) return;
    if (date !== dayKey()) {
      setError("Selecione a data de hoje para conferir o boleto.");
      return;
    }

    if (mode === "send") {
      attemptedTasks.add(row.taskId);
      onAttempt(row.taskId);
    }
    if (mode === "simulate" && !attempted) setReport(null);
    setConfirmed(false);
    setError(null);
    setBusy(true);
    try {
      const result = await getSupabaseBrowserClient().functions.invoke<PilotReport>("whatsapp-payment-reminders", {
        body: {
          mode,
          unit_code: row.unitCode,
          task_ids: [row.taskId],
          ...(mode === "send" ? { opt_in_confirmed: true } : {}),
        },
      });
      const next = result.data;
      if (result.error || !next || next.day !== date || !Array.isArray(next.rows) || !Array.isArray(next.history)) {
        throw new Error();
      }
      const status = next.rows.find(item => item.taskId === row.taskId)?.status;
      if (mode === "send" && status && NO_SUBMISSION_STATUSES.has(status) && next.history.length === 0) {
        attemptedTasks.delete(row.taskId);
      }
      if (mode === "simulate" && status === "ready_preview" && next.pilotTaskId === row.taskId) {
        setSendAfter(Date.now() + CLINICORP_MINIMUM_PAUSE_MS);
      }
      setReport(next);
    } catch {
      setError(mode === "send" || attempted
        ? "Não foi possível confirmar o resultado. Use Atualizar status para consultar a tentativa."
        : "Não foi possível conferir este boleto no Clinicorp. Tente novamente em instantes.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 border-b border-[#e7ebe7] bg-[#fafbf9] p-5 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-[#243b2e]">Boleto selecionado de {row.patientName}</p>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void execute("simulate")}>
          {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
          {attempted ? "Atualizar status" : "Conferir no Clinicorp"}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-[#a05a48]">{error}</p>}
      <div role="status" className="space-y-1 text-sm text-[#52655a]">
        {displayedStatus && (
          <p>{PILOT_STATUS_MESSAGES[displayedStatus] ?? "Aguardando confirmação do lembrete."}</p>
        )}
        {history && <p className="text-xs">WhatsApp final {history.payer_phone_last4}</p>}
        {earlierAttempts.map(item => (
          <p key={item.updated_at} className="text-xs">
            Tentativa anterior · WhatsApp final {item.payer_phone_last4} · {DISPATCH_STATUS_LABELS[item.status] ?? item.status}
          </p>
        ))}
        {checkedStatus === "ready_preview" && !attempted && !maySend && <p>Conferência concluída em simulação.</p>}
      </div>
      {maySend && row.payer && (
        <div className="space-y-3 rounded-xl border border-[#d8e8dc] bg-[#f2f9f4] p-4">
          <label className="flex items-start gap-2 text-sm text-[#243b2e]">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[#00BF63]" checked={confirmed}
              disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
            {row.payer.payer_first_name}, responsável pelo pagamento no WhatsApp final {row.payer.payer_phone_last4}, autorizou receber este lembrete.
          </label>
          {sendAfter > 0 && <p className="text-xs text-[#52655a]">Aguarde a pausa de 30 segundos para a próxima consulta ao Clinicorp.</p>}
          <Button size="sm" disabled={!confirmed || busy || sendAfter > 0} onClick={() => void execute("send")}>
            Enviar lembrete do piloto
          </Button>
        </div>
      )}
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
