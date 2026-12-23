"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BellRing,
  CalendarClock,
  ChevronRight,
  CircleAlert,
  Clock3,
  History,
  Landmark,
  LoaderCircle,
  MessageSquareText,
  Mic,
  PhoneCall,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Square,
  UserRoundCheck,
  WalletCards,
} from "lucide-react";
import { toast } from "sonner";

import { CollectionReview } from "@/components/collection-review";
import { CollectionSchedule, FollowupPanel } from "@/components/collection-followup";
import { contactChannels, defaultFilters, delayDays, filterProblem, followup, followupSummary,
  installmentGroup, localDate, matchesFollowup, milestones, type Followup } from "@/lib/collection-followup";
import { CollectionNotices } from "@/components/collection-notices";
import { noticeLabels, noticeStatus, type CollectionNotice } from "@/lib/collection-notices";
import { RenegotiationEditor } from "@/components/renegotiation-editor";
import { CollectionReturnsButton } from "@/components/collection-returns-button";
import { FinanceReportButton } from "@/components/finance-report-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { CollectionPortfolioRow as QueueRow } from "@/lib/supabase/database.types";
import { completePortfolio, groupByPatient, patientKey, summarizePortfolio, verifiedCents, type CollectionPortfolio } from "@/lib/collection-portfolio";
import { analyticsUnitCode } from "@/lib/collection-analytics";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { collectionContactStage, type CollectionContact, type CollectionStage } from "@/lib/collection-contact";
import { comparePersonNames } from "@/lib/person-name-order";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { setDictationActive } from "@/lib/dictation-activity";
import { useClinicorpCaseVerification } from "@/lib/use-clinicorp-case-verification";

type InteractionRow = {
  id: number;
  collection_case_id: number;
  performed_by: string | null;
  channel: string;
  outcome: string;
  notes: string;
  occurred_at: string;
  next_action_at: string | null;
};

type ContactContextRow = CollectionContact & {
  collection_case_id: number;
  latest_interaction: InteractionRow | null;
  last_collection: Omit<InteractionRow,"notes"|"next_action_at"> | null;
};

type ProfileRow = { user_id: string; full_name: string };

type CollectionReconciliation = {
  available: boolean;
  reason?: string;
  from?: string;
  to?: string;
  clinicorpCount: number;
  clinicorpAmount: number;
  financialReportCount: number;
  financialReportAmount: number;
  financialReportWarning: boolean;
  inCollectionCount: number;
  inCollectionAmount: number;
  waitingCount: number;
  waitingAmount: number;
  divergentCount: number;
  divergentAmount: number;
  handledAgreementCount: number;
  handledAgreementAmount: number;
  unfinishedHistoricDays: number;
  externalStatusExcludedCount: number;
  externalStatusExcludedAmount: number;
  notConfirmedCount: number;
  notConfirmedAmount: number;
  oldestCheckedAt: string | null;
  lastCheckedAt: string | null;
};

type HistoryEntry = {
  id: number | string;
  date: string;
  author: string;
  channel: string;
  text: string;
};

type CollectionPatient = {
  id: number;
  unitId: number;
  patientId: number;
  name: string;
  initials: string;
  phone: string;
  unit: "Sorocaba" | "Salto de Pirapora";
  amount: string;
  amountCents: number | null;
  eligible: boolean;
  notice: ReturnType<typeof noticeStatus>;

  dueDate: string;
  dueDateIso: string;
  eligibleAt: string;
  delay: string;
  stage: CollectionStage;
  status: string;
  nextAction: string;
  promisedPaymentAt?: string;
  contactOnAnotherBill?: boolean;
  protestedAt?: string;
  owner: string;
  follow: Followup;
  lastDay: string | null;
  lastChannel: string | null;
  lastCharge: string;
  overdueCount: number;
  installmentNumber?: number | null;
  lastInteraction?: {
    label: string;
    author: string;
    note: string;
    date: string;
  };
  history: HistoryEntry[];
  updatedAt: string;
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
};

type SpeechRecognitionErrorEventLike = { error?: string; message?: string };

type SpeechAvailability = "available" | "downloadable" | "downloading" | "unavailable";
type SpeechRecognitionOptionsLike = { langs: string[]; processLocally?: boolean; quality?: string };

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
};

type SpeechRecognitionConstructor = {
  new (): SpeechRecognitionLike;
  available?: (options: SpeechRecognitionOptionsLike) => Promise<SpeechAvailability>;
  install?: (options: SpeechRecognitionOptionsLike) => Promise<boolean>;
};

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

const stageTone: Record<CollectionStage, string> = {
  call: "bg-[#fff1d8] text-[#946614]",
  waiting: "bg-[#fff1d8] text-[#946614]",
  negotiation: "bg-[#e9f2f3] text-[#397174]",
  promise: "bg-[#e6f6ed] text-[#137044]",
  protested: "bg-[#fae8e3] text-[#9b4d3e]",
};

const stageLabels: Record<CollectionStage, string> = {
  call: "Primeiro contato",
  waiting: "Aguardando resposta",
  negotiation: "Em negociação",
  promise: "Pagamento prometido",
  protested: "Protestado",
};

const channelLabels: Record<string, string> = {
  ...contactChannels,
  system: "LYVRA",
};

const outcomeLabels: Record<string, string> = {
  contact: "Contato realizado",
  no_contact: "Sem contato",
  promise: "Promessa de pagamento",
  negotiation: "Negociação",
  renegotiated: "Renegociação concluída",
  payment: "Pagamento confirmado",
  payment_reported: "Pagamento informado • aguardando Clinicorp",
  protest: "Protesto",
  note: "Observação",
};

const COLLECTION_PAGE_SIZE = 300;
const COLLECTION_RENDER_BATCH = 200;

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format;
const dayFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" });
const dateOnly = (value: string) => dayFormat.format(new Date(`${value}T12:00:00Z`));
const dateTime = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
const contactFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
const contactDate = (value: string) => contactFormat.format(new Date(value));
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });
const saoPauloDayKey = (date = new Date()) => dayKeyFormat.format(date);

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

function daysLate(dueDate: string) {
  const days = delayDays(dueDate,saoPauloDayKey());
  return days === 1 ? "1 dia em atraso" : `${days} dias em atraso`;
}

function actionText(plan:Followup) {
  const when=!plan.at ? "" : (plan.at.length===10?dateOnly(plan.at):dateTime(plan.at))+" · ";
  return when+plan.label+(plan.planned?" (sugestão)":"");
}

async function fetchCollectionCaseHistory(caseId: number) {
  const supabase = getSupabaseBrowserClient();
  const result = await supabase
    .from("collection_interactions")
    .select("id,collection_case_id,performed_by,channel,outcome,notes,occurred_at,next_action_at")
    .eq("collection_case_id", caseId)
    .order("occurred_at", { ascending: true })
    .order("id", { ascending: true });
  if (result.error) throw result.error;
  return (result.data ?? []) as unknown as InteractionRow[];
}

function CollectionMetric({ icon: Icon, label, value, detail, tone, onClick, active = false }: { icon: typeof BellRing; label: string; value: string; detail: string; tone: string; onClick?: () => void; active?: boolean }) {
  const content = <>
    <div className="flex items-center gap-2.5">
      <div className={`grid size-8 shrink-0 place-items-center rounded-xl ${tone}`}><Icon className="size-4" /></div>
      <p className="font-display text-2xl font-semibold leading-none text-[#192820]">{value}</p>
    </div>
    <p className="mt-2 text-sm font-medium text-[#35483e]">{label}</p>
    <p className="mt-1 hidden text-xs text-[#65736b] sm:block">{detail}</p>
  </>;
  if (onClick) return <button type="button" onClick={onClick} className={`surface-card flex flex-col rounded-[20px] p-3 text-left transition sm:p-4 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00BF63]/40 ${active ? "ring-2 ring-[#00BF63]/30" : ""}`}>{content}</button>;
  return <article className="surface-card rounded-[22px] p-5">{content}</article>;
}

type LinkedAgreement = { id: string; late: number };
type AgreementAlerts = { late: number; cases: Record<string, LinkedAgreement> };

export function CollectionsJourney({ unit, portfolio, onAgreements }: {
  unit: string;
  portfolio: CollectionPortfolio;
  onAgreements?: () => void;
}) {
  const multiple = portfolio === "multiple";
  const queueName = multiple ? "Para renegociar" : "Régua de cobrança";
  const [alerts, setAlerts] = useState<AgreementAlerts>();
  const [alertError, setAlertError] = useState(false);
  const [queue, setQueue] = useState<QueueRow[]>([]);
  const [contactContexts, setContactContexts] = useState<ContactContextRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [notices, setNotices] = useState<CollectionNotice[]>([]);
  const [noticeFilter, setNoticeFilter] = useState("all");
  const [showReconciliation, setShowReconciliation] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<InteractionRow[]>([]);
  const loadingRef = useRef<string | null>(null);
  const loadGeneration = useRef(0);

  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [monthFilter, setMonthFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [quickPeriod, setQuickPeriod] = useState("all");
  const [filters,setFilters]=useState(defaultFilters);
  const [overdueFilter, setOverdueFilter] = useState("all");
  const [patientQuery, setPatientQuery] = useState("");
  const [collectionTab, setCollectionTab] = useState("portfolio");

  const loadKey = JSON.stringify([unit, portfolio]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  const load = useCallback(async (silent = false, force = false) => {
    if (!force && loadingRef.current === loadKey) return;
    loadingRef.current = loadKey;
    const generation = ++loadGeneration.current;
    const current = () => generation === loadGeneration.current;
    if (!silent) setLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const selectedCode = analyticsUnitCode(unit);
      const loadAlerts=supabase.rpc("get_renegotiation_alerts", {
        p_unit_code: selectedCode ?? undefined,
      }).then(({ data, error }) => {
        if (!current()) return;
        setAlertError(Boolean(error || !data));
        setAlerts(error || !data ? undefined : data as unknown as AgreementAlerts);
      });
      const queueRows: QueueRow[] = [];
      const contactRows: ContactContextRow[] = [];
      // Uma sincronização pode mudar a contagem durante a paginação. Releia uma vez.
      for (let attempt = 0; attempt < 2; attempt++) {
        queueRows.length = 0;
        let afterId = 0;
        for (;;) {
          const result = await supabase.rpc("get_collection_portfolio_page", {
            p_unit_code: selectedCode,
            p_portfolio: portfolio,
            p_after_id: afterId,
            p_limit: COLLECTION_PAGE_SIZE,
          });
          if (!current()) return;
          if (result.error) throw result.error;
          const page = result.data;
          queueRows.push(...page);
          if (page.length < COLLECTION_PAGE_SIZE) break;
          const last = page[page.length - 1].id;
          if (last <= afterId) throw new Error("Não foi possível conferir a próxima página.");
          afterId = last;
        }
        contactRows.length=0;
        if (completePortfolio(queueRows, portfolio)) {
          const eligibleIds = queueRows.filter(row => row.is_eligible).map(row => row.id);
          for (let offset = 0; offset < eligibleIds.length; offset += 500) {
            const batch=eligibleIds.slice(offset,offset+500);
            const result=await supabase.rpc("get_collection_followup",{p_case_ids:batch});
            if (!current()) return;
            if (result.error) throw result.error;
            const ids=new Set(result.data.map(c=>c.collection_case_id));
            if (result.data.length!==batch.length || !batch.every(id=>ids.has(id))) break;
            contactRows.push(...(result.data as unknown as ContactContextRow[]));
          }
          if (contactRows.length===eligibleIds.length) break;
        }
        if (attempt) throw new Error("A carteira mudou durante a leitura. Atualize para conferir o saldo.");
      }
      const [profileResult, noticeResult] = await Promise.all([
        supabase.from("profiles").select("user_id,full_name").eq("is_active", true),
        multiple ? supabase.rpc("get_collection_notices", { p_unit_code: selectedCode }) : null,
        loadAlerts,
      ]);
      if (noticeResult?.error) throw noticeResult.error;
      if (profileResult.error) throw profileResult.error;
      if (!current()) return;
      setLoadedKey(loadKey);
      setNotices((noticeResult?.data ?? []) as unknown as CollectionNotice[]);
      setQueue(queueRows);
      setContactContexts(contactRows);
      setProfiles((profileResult.data ?? []) as unknown as ProfileRow[]);
    } catch (error) {
      if (!current()) return;
      setLoadedKey(null);
      if (silent) return;
      toast.error("Não foi possível carregar a carteira", { description: error instanceof Error ? error.message : "Tente novamente." });
    } finally {
      if (current()) { loadingRef.current = null; setLoading(false); }
    }
  }, [unit, portfolio, multiple, loadKey]);

  const activeLoad = useRef<typeof load | null>(null);
  const invalidateLoad = useCallback(() => { ++loadGeneration.current; }, []);
  useEffect(() => {
    activeLoad.current = load;
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(timer);
      activeLoad.current = null;
      invalidateLoad();
      loadingRef.current = null;
    };
  }, [load,invalidateLoad]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void load(true); };
    const interval = window.setInterval(refresh, 300_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("focus", refresh); };
  }, [load]);
  useEffect(() => {
    let active = true;
    if (selectedId) void fetchCollectionCaseHistory(selectedId)
      .then(rows => { if (active) setSelectedHistory(rows); })
      .catch(() => { if (active) setSelectedHistory([]); });
    return () => { active = false; };
  }, [selectedId]);

  const refreshRegisteredCase = async (patient: CollectionPatient) => {
    if (activeLoad.current !== load) {
      void activeLoad.current?.(true, true);
      return;
    }

    const generation = loadGeneration.current;
    try {
      const supabase = getSupabaseBrowserClient();
      const [caseResult, contactResult] = await Promise.all([
        supabase.from("collection_cases")
          .select("status,next_action_at,protested_at,updated_at")
          .eq("id", patient.id)
          .eq("unit_id", patient.unitId)
          .maybeSingle(),
        supabase.rpc("get_collection_followup", { p_case_ids: [patient.id] }),
      ]);
      if (generation !== loadGeneration.current) return;
      const updatedCase = caseResult.data;
      const contact = (contactResult.data as unknown as ContactContextRow[] | null)?.[0];
      if (caseResult.error || contactResult.error || !updatedCase || !contact) {
        await load(true, true);
        return;
      }

      // A recarga iniciada antes do registro pode conter a situação anterior.
      const refreshWasRunning = loadingRef.current !== null;
      ++loadGeneration.current;
      loadingRef.current = null;
      setLoading(false);

      const siblingIds = new Set(queue
        .filter((row) => row.unit_id === patient.unitId && row.patient_id === patient.patientId)
        .map((row) => row.id));
      setQueue((rows) => rows.map((row) => row.id === patient.id ? { ...row, ...updatedCase } : row));
      setContactContexts((rows) => [
        ...rows.filter((row) => row.collection_case_id !== patient.id).map((row) => siblingIds.has(row.collection_case_id) ? {
          ...row,
          has_patient_contact: contact.has_patient_contact,
          patient_contact_outcome: contact.patient_contact_outcome,
        } : row),
        contact,
      ]);

      if (refreshWasRunning || updatedCase.status === "paid" || updatedCase.status === "closed") {
        void load(true, true);
      }
    } catch {
      if (generation === loadGeneration.current) await load(true, true);
    }
  };

  const profileById = useMemo(() => new Map(profiles.map((profile) => [profile.user_id, profile.full_name])), [profiles]);
  const contactByCase = useMemo(() => new Map(
    contactContexts.map((contact) => [contact.collection_case_id, contact]),
  ), [contactContexts]);

  const noticesByPatient = useMemo(() => {
    const map = new Map<string, CollectionNotice[]>();
    for (const event of notices) {
      const key = `${event.unit_id}:${event.patient_id}`;
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    return map;
  }, [notices]);

  const todayKey = saoPauloDayKey();
  const patients = useMemo<CollectionPatient[]>(() => queue
    .filter((row) => !["paid", "closed"].includes(row.status) && !["paid", "cancelled", "refunded"].includes(row.installment_status ?? ""))
    .map((row) => {
      const overdueCount = Number(row.overdue_count);
      const amountCents = verifiedCents(row);
      const contact = contactByCase.get(row.id);
      const state = collectionContactStage(row.status, row.next_action_at, contact);
      const events = noticesByPatient.get(`${row.unit_id}:${row.patient_id}`) ?? [];
      const notice = row.status === "protested" ? "protested" : noticeStatus(events, row.id);
      if (notice === "protested") state.stage = "protested";
      else if (state.stage === "call" && notice !== "none") state.stage = "negotiation";
      const latestInteraction = contact?.latest_interaction;
      const last=contact?.last_collection;
      const lastDay=last ? localDate(last.occurred_at) : null;
      const lastCharge=last ? [dateTime(last.occurred_at),channelLabels[last.channel]??last.channel,
        last.performed_by ? profileById.get(last.performed_by)??"Equipe" : "Equipe"].join(" · ") : "Sem cobrança registrada";
      const agreedAt=state.promisedPaymentAt ?? (contact?.last_action_outcome
        ? contact.last_action_next_at : state.stage==="call" || state.contactOnAnotherBill ? null : row.next_action_at);
      const plan=followup({
        due:row.due_date,eligibleAt:row.eligible_at,today:todayKey,eligible:row.is_eligible,
        verified:amountCents!==null,stage:state.stage,notice,lastDay,agreedAt,
        reported:contact?.last_action_outcome==="payment_reported",sibling:!!state.contactOnAnotherBill,
        linked:!!alerts?.cases?.[row.id], alertError,
      });
      const rowInteractions = row.id === selectedId && selectedHistory[0]?.collection_case_id === row.id
        ? selectedHistory
        : latestInteraction ? [latestInteraction] : [];
      const latestInteractionAuthor = latestInteraction
        ? latestInteraction.performed_by
          ? profileById.get(latestInteraction.performed_by) ?? "Equipe"
          : "LYVRA"
        : null;
      const history: HistoryEntry[] = [
        {
          id: `system-${row.id}`,
          date: dateOnly(row.eligible_at),
          author: "LYVRA",
          channel: "Entrada automática",
          text: row.notes || "Caso liberado para a régua de cobrança após o prazo configurado.",
        },
        ...rowInteractions.map((entry) => ({
          id: entry.id,
          date: dateTime(entry.occurred_at),
          author: entry.performed_by ? profileById.get(entry.performed_by) ?? "Equipe" : "LYVRA",
          channel: [channelLabels[entry.channel] ?? entry.channel, outcomeLabels[entry.outcome] ?? entry.outcome].join(" · "),
          text: entry.notes,
        })),
      ];
      return {
        id: row.id,
        unitId: row.unit_id,
        patientId: row.patient_id,
        name: row.patient_name,
        initials: initials(row.patient_name),
        phone: row.phone || "Telefone não informado",
        unit: row.unit_name === "Salto de Pirapora" ? "Salto de Pirapora" : "Sorocaba",
        amount: amountCents === null ? "Em conferência" : brl(amountCents / 100),
        amountCents,
        eligible: row.is_eligible,
        notice,
        dueDate: dateOnly(row.due_date),
        dueDateIso: row.due_date,
        eligibleAt: row.eligible_at,
        delay: daysLate(row.due_date),
        ...state,
        status: !row.is_eligible ? "Aguardando prazo" : contact?.last_action_outcome === "payment_reported" ? "Pagamento informado" : stageLabels[state.stage],
        follow:plan, lastDay, lastChannel:last?.channel??null, lastCharge:row.is_eligible?lastCharge:"Aguardando prazo",
        nextAction:actionText(plan),
        protestedAt: row.protested_at ? dateTime(row.protested_at) : undefined,
        owner: row.responsible_user_id ? row.responsible_name || "Equipe" : overdueCount === 1 ? "Duda" : "Daiane",
        overdueCount,
        installmentNumber: row.installment_number,
        lastInteraction: latestInteraction && latestInteractionAuthor ? {
          label: outcomeLabels[latestInteraction.outcome] ?? "Atualização",
          author: latestInteractionAuthor,
          note: latestInteraction.notes,
          date: contactDate(latestInteraction.occurred_at),
        } : undefined,
        history,
        updatedAt: row.updated_at,
      };
    }), [queue, contactByCase, profileById, noticesByPatient, selectedId, selectedHistory, alerts, alertError, todayKey]);

  const selectedUnit = useMemo(() => patients.filter((patient) => unit === "todas" || (unit === "sorocaba" ? patient.unit === "Sorocaba" : patient.unit === "Salto de Pirapora")), [patients, unit]);
  const availableYears = Array.from({length: Number(todayKey.slice(0,4))-2015+2}, (_,index) => String(Number(todayKey.slice(0,4))+1-index));
  const quickStart = useMemo(() => {
    if (quickPeriod === "all") return "";
    const start = new Date(`${todayKey}T12:00:00-03:00`);
    start.setUTCDate(start.getUTCDate() - (Number(quickPeriod) - 1));
    return saoPauloDayKey(start);
  }, [quickPeriod, todayKey]);

  const portfolioSummary = useMemo(() => summarizePortfolio(selectedUnit), [selectedUnit]);
  const allByPatient = useMemo(() => groupByPatient(selectedUnit), [selectedUnit]);
  const owners=useMemo(()=>[...new Set(selectedUnit.map(p=>p.owner))].sort(comparePersonNames),[selectedUnit]);
  const balances=useMemo(()=>new Map([...allByPatient].map(([key,titles])=>{
    const total=summarizePortfolio(titles);
    return [key,total.unverified?null:total.cents] as const;
  })),[allByPatient]);
  const problem=filterProblem(filters)||(dateFrom&&dateTo&&dateFrom>dateTo?"Confira as datas de vencimento.":"");
  const searched = useMemo(() => {
    if (problem) return [];
    const normalized = patientQuery.trim().toLocaleLowerCase("pt-BR");
    return selectedUnit.filter((patient) => {
      const due = patient.dueDateIso;
      if (quickStart && (due < quickStart || due > todayKey)) return false;
      if (dateFrom && due < dateFrom) return false;
      if (dateTo && due > dateTo) return false;
      if (yearFilter !== "all" && due.slice(0, 4) !== yearFilter) return false;
      if (monthFilter !== "all" && due.slice(5, 7) !== monthFilter) return false;
      if (noticeFilter !== "all" && patient.notice !== noticeFilter) return false;
      if (overdueFilter === "two" && patient.overdueCount !== 2) return false;
      if (overdueFilter === "three" && patient.overdueCount !== 3) return false;
      if (overdueFilter === "four" && patient.overdueCount < 4) return false;
      if (!matchesFollowup(patient,filters,todayKey,balances.get(patientKey(patient))??null)) return false;
      return !normalized || patient.name.toLocaleLowerCase("pt-BR").includes(normalized);
    });
  }, [selectedUnit, quickStart, todayKey, dateFrom, dateTo, yearFilter, monthFilter, patientQuery, overdueFilter, noticeFilter,filters,balances,problem]);

  const clearPeriodFilters = () => {
    setFilters(defaultFilters);
    setQuickPeriod("all");
    setDateFrom("");
    setDateTo("");
    setMonthFilter("all");
    setYearFilter("all");
    setOverdueFilter("all");
    setNoticeFilter("all");
    setPatientQuery("");
    setCollectionTab("portfolio");
  };

  const setQuick = (days: string) => {
    setQuickPeriod(days);
    setDateFrom("");
    setDateTo("");
    setMonthFilter("all");
    setYearFilter("all");
  };

  const pendingSummary = useMemo(() => summarizePortfolio(searched), [searched]);
  const ready = searched.filter(patient => patient.eligible);
  const compareByEntry = (left: CollectionPatient, right: CollectionPatient) =>
    left.eligibleAt.localeCompare(right.eligibleAt) || comparePersonNames(left.name, right.name);
  const portfolioRows = [...searched].sort(compareByEntry);
  const actionsDue=ready.filter(p=>p.follow.dueNow).sort((a,b)=>
    (a.follow.day??"").localeCompare(b.follow.day??"")||compareByEntry(a,b));
  const firstContact = ready.filter(patient => patient.stage === "call").sort(compareByEntry);
  const waitingForReply = ready.filter(patient => patient.stage === "waiting").sort(compareByEntry);
  const promises = ready
    .filter((patient) => patient.stage === "promise")
    .sort((left, right) => (left.promisedPaymentAt ?? "").localeCompare(right.promisedPaymentAt ?? "") || compareByEntry(left, right));
  const promisesToCheck = promises.filter((patient) => patient.promisedPaymentAt
    && saoPauloDayKey(new Date(patient.promisedPaymentAt)) <= todayKey);
  const negotiating = ready
    .filter((patient) => patient.stage === "negotiation")
    .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime() || compareByEntry(left, right));
  const protested = ready.filter((patient) => patient.stage === "protested").sort(compareByEntry);
  const selected = selectedUnit.find((patient) => patient.eligible && patient.id === selectedId) ?? null;
  const current = loadedKey === loadKey;
  const filtered = pendingSummary.count !== portfolioSummary.count;

  const queueTabs: Record<string, { title: string; rows: CollectionPatient[] }> = {
    portfolio: { title: "Carteira", rows: portfolioRows },
    due: { title: "Ações até hoje", rows: actionsDue },
    all: { title: "Primeiro contato", rows: firstContact },
    today: { title: "Aguardando resposta", rows: waitingForReply },
    promises: { title: "Promessas", rows: promises },
    negotiating: { title: "Negociações", rows: negotiating },
    protested: { title: "Protestados", rows: protested },
  };
  const activeQueue = queueTabs[collectionTab] ?? queueTabs.portfolio;
  const activeSummary = summarizePortfolio(activeQueue.rows);
  function queueReport() {
    const unitLabel = unit === "todas" ? "Todas as unidades autorizadas" : unit === "salto" ? "Salto de Pirapora" : "Sorocaba";
    const overdueLabel = !multiple ? "1 boleto vencido" : overdueFilter === "two" ? "Exatamente 2 vencidos" : overdueFilter==="three"?"Exatamente 3 vencidos":overdueFilter==="four"?"4 ou mais vencidos":"2 ou mais vencidos";
    const reportFilters = [unitLabel, quickPeriod !== "all" && `Últimos ${quickPeriod} dias`,
      dateFrom && `De ${dateOnly(dateFrom)}`, dateTo && `Até ${dateOnly(dateTo)}`,
      monthFilter !== "all" && `Mês ${monthFilter}`, yearFilter !== "all" && `Ano ${yearFilter}`,
      overdueLabel, ...followupSummary(filters), noticeFilter !== "all" && noticeLabels[noticeFilter as keyof typeof noticeLabels], patientQuery.trim() && `Busca: ${patientQuery.trim()}`].filter(Boolean);
    const summary = activeSummary;
    return {
      title: `${queueName} · ${activeQueue.title}`,
      subtitle: `${reportFilters.join(" · ")}\n${summary.patients} paciente(s) · ${summary.count} boleto(s) · Saldo conferido ${brl(summary.cents / 100)} · ${summary.unverified} em conferência`,
      columnWeights: [123, 85, 82, 100, 84, 103, 123, ...(multiple ? [75] : [])],
      columns: ["Paciente, unidade e responsável", "Parcela e vencimento", "Saldo", "Etapa por atraso",
        "Situação", "Última cobrança", "Próxima ação", ...(multiple ? ["AR e protesto"] : [])],
      rows: activeQueue.rows.map(row => [
        row.name+"\n"+row.unit+"\n"+row.owner, (row.installmentNumber??"—")+" · "+row.dueDate+"\n"+row.delay,
        row.amount, installmentGroup(row.overdueCount)+" · "+row.follow.band,
        row.status+(collectionTab==="negotiating" && row.lastInteraction
          ? " · "+[row.lastInteraction.date,row.lastInteraction.label,row.lastInteraction.author].join(" · "):""),
        row.lastCharge, row.nextAction,...(multiple ? [noticeLabels[row.notice]] : []),
      ]),
      filename: `LYVRA-${multiple ? "renegociacao" : "cobranca"}-${collectionTab}-${unit}-${todayKey}.pdf`,
    };
  }

  return <div className="space-y-5">
    {alertError && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm">Alertas de renegociação indisponíveis. Atualize a régua para conferir os acordos.</p>}
    {alerts && alerts.late > 0 && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#fae8e3] p-4 text-sm text-[#843a2d]">
      <span><strong>{alerts.late === 1 ? "1 parcela renegociada em atraso" : alerts.late + " parcelas renegociadas em atraso"}</strong> nas unidades selecionadas. Confira a baixa antes de cobrar.</span>
      {onAgreements && <Button variant="outline" size="sm" onClick={onAgreements}>Ver renegociações</Button>}
    </div>}
    <section className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-[24px] p-5 md:p-6">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <WalletCards className="size-5 text-[#00884a]" />
          <h2 className="font-semibold text-[#183b32]">{multiple ? "2 ou mais boletos vencidos por paciente" : "1 boleto vencido por paciente"}</h2>
          <Badge variant="secondary">Carteira de {multiple ? "Daiane" : "Duda"}</Badge>
        </div>
        {current && !loading && <div className="mt-3" aria-live="polite">
          <p className="text-xs font-medium text-[#52635a]">{portfolioSummary.unverified ? "Total parcial conferido" : "Total vencido em aberto"} · Todos os meses</p>
          <p className="font-display mt-1 text-3xl font-semibold tabular-nums text-[#183b32]">{balanceLabel(portfolioSummary)}</p>
          <p className="mt-1 text-sm text-[#52635a]">{summaryLabel(portfolioSummary)}</p>
          {portfolioSummary.scheduled > 0 && <p className="mt-1 text-xs text-[#6b756f]">{portfolioSummary.scheduled === 1 ? "1 boleto aguarda" : `${portfolioSummary.scheduled} boletos aguardam`} o prazo de 3 dias úteis para contato.</p>}
        </div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <CollectionReturnsButton key={unit} unit={unit} />
        <Button variant="outline" size="icon" aria-label="Atualizar carteira" onClick={() => void load()} disabled={loading} className="rounded-xl">{loading ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}</Button>
      </div>
    </section>
    {loading ? <p role="status" className="p-4 text-sm">Conferindo os boletos vencidos de todos os meses…</p>
      : !current ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-4 text-sm">
        Não foi possível conferir a carteira. <Button variant="outline" onClick={() => void load()}>Tentar novamente</Button>
      </div> : <>
    <section className="surface-card rounded-[24px] p-5 md:p-6">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div><div className="flex items-center gap-2"><CalendarClock className="size-4 text-[#00884a]" /><p className="text-sm font-semibold text-[#2d3e34]">Filtrar por vencimento</p></div><p className="mt-1 text-xs text-[#87928c]">Os filtros mudam a lista e o subtotal. A carteira considera todos os meses.</p></div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={quickPeriod === "7" ? "default" : "outline"} onClick={() => setQuick("7")} className="rounded-xl">7 dias</Button>
            <Button type="button" size="sm" variant={quickPeriod === "30" ? "default" : "outline"} onClick={() => setQuick("30")} className="rounded-xl">30 dias</Button>
            <Button type="button" size="sm" variant={quickPeriod === "90" ? "default" : "outline"} onClick={() => setQuick("90")} className="rounded-xl">90 dias</Button>
            <Button type="button" size="sm" variant="ghost" onClick={clearPeriodFilters} className="rounded-xl">Limpar</Button>
          </div>
        </div>
        <div className={`grid grid-cols-2 gap-3 ${multiple ? "lg:grid-cols-3 2xl:grid-cols-6" : "lg:grid-cols-4"}`}>
          <div><Label htmlFor="portfolio-from" className="mb-1.5 block text-xs text-[#52635a]">De</Label><Input id="portfolio-from" type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setQuickPeriod("all"); }} className="h-10 rounded-xl" /></div>
          <div><Label htmlFor="portfolio-to" className="mb-1.5 block text-xs text-[#52635a]">Até</Label><Input id="portfolio-to" type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setQuickPeriod("all"); }} className="h-10 rounded-xl" /></div>
          <div><Label htmlFor="portfolio-month" className="mb-1.5 block text-xs text-[#52635a]">Mês</Label><Select value={monthFilter} onValueChange={(value) => { setMonthFilter(value); setQuickPeriod("all"); }}><SelectTrigger id="portfolio-month" className="h-10 w-full rounded-xl px-2 text-xs sm:text-sm"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todos os meses</SelectItem><SelectItem value="01">Janeiro</SelectItem><SelectItem value="02">Fevereiro</SelectItem><SelectItem value="03">Março</SelectItem><SelectItem value="04">Abril</SelectItem><SelectItem value="05">Maio</SelectItem><SelectItem value="06">Junho</SelectItem><SelectItem value="07">Julho</SelectItem><SelectItem value="08">Agosto</SelectItem><SelectItem value="09">Setembro</SelectItem><SelectItem value="10">Outubro</SelectItem><SelectItem value="11">Novembro</SelectItem><SelectItem value="12">Dezembro</SelectItem></SelectContent></Select></div>
          <div><Label htmlFor="portfolio-year" className="mb-1.5 block text-xs text-[#52635a]">Ano</Label><Select value={yearFilter} onValueChange={(value) => { setYearFilter(value); setQuickPeriod("all"); }}><SelectTrigger id="portfolio-year" className="h-10 w-full rounded-xl px-2 text-xs sm:text-sm"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todos os anos</SelectItem>{availableYears.map((year) => <SelectItem key={year} value={year}>{year}</SelectItem>)}</SelectContent></Select></div>
          {multiple && <>
            <div className="col-span-2 sm:col-span-1"><Label htmlFor="overdue-count" className="mb-1.5 block text-xs text-[#52635a]">Boletos vencidos</Label>
              <Select value={overdueFilter} onValueChange={setOverdueFilter}>
                <SelectTrigger id="overdue-count" className="h-10 w-full rounded-xl"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">2 ou mais vencidos</SelectItem><SelectItem value="two">Exatamente 2 vencidos</SelectItem>
                  <SelectItem value="three">Exatamente 3 vencidos</SelectItem><SelectItem value="four">4 ou mais vencidos</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="col-span-2 sm:col-span-1"><Label htmlFor="notice-status" className="mb-1.5 block text-xs text-[#52635a]">Carta de AR e protesto</Label>
              <Select value={noticeFilter} onValueChange={value => { setNoticeFilter(value); setCollectionTab("portfolio"); }}>
                <SelectTrigger id="notice-status" className="h-10 w-full rounded-xl"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">Todas as etapas</SelectItem>
                  {Object.entries(noticeLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:w-72"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#8b9690]" /><Input value={patientQuery} onChange={(event) => setPatientQuery(event.target.value)} placeholder="Buscar paciente" aria-label="Buscar paciente" className="h-10 rounded-xl pl-9" /></div>
          {filtered && <p role="status" className="text-sm text-[#365146]">Seleção · {summaryLabel(pendingSummary)} · <strong>{balanceLabel(pendingSummary)}</strong></p>}
          <Button variant="ghost" className="rounded-xl text-xs" aria-expanded={showReconciliation} onClick={() => setShowReconciliation(value => !value)}>
            {showReconciliation ? "Ocultar conciliação" : "Conciliação geral do Clinicorp"}
          </Button>
        </div>
        <FollowupPanel filters={filters} change={setFilters} owners={owners} multiple={multiple} problem={problem}/>
      </div>
    </section>
    {showReconciliation && <Reconciliation key={JSON.stringify([unit, quickStart, dateFrom, dateTo, monthFilter, yearFilter, todayKey])}
      unit={unit} from={quickStart || dateFrom} to={quickStart ? todayKey : dateTo} month={monthFilter} year={yearFilter} />}

    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <CollectionMetric icon={PhoneCall} label="Primeiro contato" value={String(groupByPatient(firstContact).size)} detail="Pacientes sem contato registrado" onClick={() => setCollectionTab("all")} active={collectionTab === "all"} tone="bg-[#fff1d8] text-[#946614]" />
      <CollectionMetric icon={CalendarClock} label="Promessas para conferir" value={String(groupByPatient(promisesToCheck).size)} detail="Pacientes com pagamento combinado até hoje" tone="bg-[#e6f6ed] text-[#137044]" onClick={() => setCollectionTab("promises")} active={collectionTab === "promises"} />
      <CollectionMetric icon={MessageSquareText} label="Em negociação" value={String(groupByPatient(negotiating).size)} detail="Pacientes em acompanhamento" onClick={() => setCollectionTab("negotiating")} active={collectionTab === "negotiating"} tone="bg-[#e9f2f3] text-[#397174]" />
      <CollectionMetric icon={Landmark} label="Pacientes protestados" value={String(groupByPatient(protested).size)} detail="Acompanhamento separado" onClick={() => setCollectionTab("protested")} active={collectionTab === "protested"} tone="bg-[#fae8e3] text-[#9b4d3e]" />
    </section>

    <section className="lyvra-split-collections">
      <div className="surface-card min-w-0 overflow-hidden rounded-[24px]">
        <Tabs value={collectionTab} onValueChange={setCollectionTab}>
          <div className="border-b border-[#e7ebe7] p-5 md:px-6">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h3 className="font-display text-xl font-semibold text-[#192820]">{queueName}</h3>
                  <p className="mt-1 text-sm text-[#52635a]">{multiple ? "Abra o paciente e escolha um boleto para negociar, registrar carta de AR ou acompanhar o protesto." : "Escolha um boleto para consultar o histórico e registrar o contato."}</p>
                </div>
                <FinanceReportButton report={queueReport} disabled={!activeQueue.rows.length} />
              </div>
              <div className="min-w-0">
                <TabsList aria-label="Etapa da carteira" className="h-auto! w-full flex-wrap justify-start gap-1 rounded-xl bg-[#f1f4f0] p-1 [&>button]:h-auto! [&>button]:min-h-9">
                  <TabsTrigger value="portfolio" className="rounded-lg px-3 py-2">Carteira <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1.5">{pendingSummary.patients}</Badge></TabsTrigger>
                  <TabsTrigger value="due" className="rounded-lg px-3">Ações até hoje <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1.5">{groupByPatient(actionsDue).size}</Badge></TabsTrigger>
                  <TabsTrigger value="all" title="Pacientes sem primeiro contato" className="rounded-lg px-3">Primeiro contato <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1.5">{groupByPatient(firstContact).size}</Badge></TabsTrigger>
                  <TabsTrigger value="today" title="Pacientes aguardando resposta" className="rounded-lg px-3">Hoje <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1.5">{groupByPatient(waitingForReply).size}</Badge></TabsTrigger>
                  <TabsTrigger value="promises" title="Pagamentos com data combinada" className="rounded-lg px-3">Promessas <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1.5">{groupByPatient(promises).size}</Badge></TabsTrigger>
                  <TabsTrigger value="negotiating" className="rounded-lg px-3">Negociações <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1.5">{groupByPatient(negotiating).size}</Badge></TabsTrigger>
                  <TabsTrigger value="protested" className="rounded-lg px-3 text-[#8f4b3f]">Protestados <Badge className="ml-1 h-5 min-w-5 bg-[#f6ddd7] px-1.5 text-[10px] text-[#934c3e] hover:bg-[#f6ddd7]">{groupByPatient(protested).size}</Badge></TabsTrigger>
                </TabsList>
              </div>
            </div>
          </div>
          <TabsContent value={collectionTab} key={collectionTab} className="m-0">
            {collectionTab==="due" && <p className="bg-[#eef7f2] px-5 py-3 text-sm text-[#295641]">Retornos, promessas e sugestões com prazo até hoje, do mais antigo ao mais recente. Confira os contatos do paciente antes de agir. Nenhuma mensagem é enviada por esta lista.</p>}
            {collectionTab !== "portfolio" && <p className="border-b px-5 py-3 text-sm text-[#52635a]">
              {summaryLabel(activeSummary)} · {balanceLabel(activeSummary)}
            </p>}
            {collectionTab === "protested" && !multiple
              ? <ProtestedBlock patients={protested} onOpen={setSelectedId} loading={loading} />
              : <CollectionTable patients={activeQueue.rows} allByPatient={allByPatient} multiple={multiple} onOpen={setSelectedId} />}
          </TabsContent>
        </Tabs>
      </div>

      <aside className="min-w-0 space-y-5">
        <div className="rounded-[24px] bg-[#10221f] p-6 text-white shadow-[0_18px_45px_rgba(24,59,50,.13)]"><div className="flex items-center justify-between"><p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Avisos de cobrança</p><BellRing className="size-5 text-[#00BF63]" /></div><p className="font-display mt-5 text-2xl font-semibold">{waitingForReply.length ? `${groupByPatient(waitingForReply).size} aguardando resposta` : "Nenhuma resposta pendente"}</p><p className="mt-2 text-sm leading-6 text-white/55">Acompanhe as respostas na aba Hoje e os pagamentos combinados na aba Promessas.</p></div>
        <div className="surface-card rounded-[24px] p-5 md:p-6">
          <p className="eyebrow">ETAPAS POR ATRASO</p>
          <p className="mt-2 text-sm text-[#52635a]">Sugestões internas. Nenhuma etapa envia mensagens, cartas ou títulos para protesto.</p>
          <div className="mt-5 grid gap-4 @3xl:grid-cols-2 @min-[1580px]:grid-cols-1">
            {milestones.map(m=><JourneyStep key={m.days} number={String(m.days)} title={m.label}
              detail={m.days===3?"Após 3 dias úteis":"Após "+m.days+" dias corridos"} last/>)}
          </div>
        </div>
      </aside>
    </section>

    </>}
    <NegotiationSheet events={multiple && selected ? noticesByPatient.get(patientKey(selected)) ?? [] : undefined}
      onNoticeChange={() => void load(true, true)} key={selected?.id ?? "empty"} linked={selected ? alerts?.cases?.[selected.id] : undefined} patient={selected} onClose={() => setSelectedId(null)} onRegistered={refreshRegisteredCase} />
  </div>;
}

function balanceLabel(summary: ReturnType<typeof summarizePortfolio>) {
  if (summary.count && summary.unverified === summary.count) return "Em conferência";
  return brl(summary.cents / 100);
}

function summaryLabel(summary: ReturnType<typeof summarizePortfolio>) {
  const people = summary.patients === 1 ? "1 paciente" : `${summary.patients} pacientes`;
  const bills = summary.count === 1 ? "1 boleto" : `${summary.count} boletos`;
  return `${people} · ${bills}${summary.unverified ? ` · ${summary.unverified} em conferência · saldo parcial` : ""}`;
}

function Reconciliation({ unit, from, to, month, year }: { unit: string; from: string; to: string; month: string; year: string }) {
  const [reconciliation, setReconciliation] = useState<CollectionReconciliation | null>(null);
  const [reconciliationError, setError] = useState<string | null>(null);
  const [checkedAt] = useState(Date.now);
  useEffect(() => {
    const controller = new AbortController();
    void getSupabaseBrowserClient().rpc("get_clinicorp_collection_reconciliation", {
      p_unit_code: analyticsUnitCode(unit),
      p_date_from: from || null,
      p_date_to: to || null,
      p_month: month === "all" ? null : Number(month),
      p_year: year === "all" ? null : Number(year),
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      const result = data as unknown as CollectionReconciliation | null;
      if (!error && result?.available) setReconciliation(result);
      else setError(result?.reason ?? "Tente novamente.");
    });
    return () => controller.abort();
  }, [unit, from, to, month, year]);
  if (!reconciliation && !reconciliationError) return <p role="status" className="text-sm">Consultando a conciliação geral…</p>;
  return <>
    {reconciliation && (
      <section className="surface-card rounded-[24px] p-5 md:p-6" aria-label="Conciliação financeira Clinicorp">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="font-display text-xl font-semibold text-[#192820]">Conciliação financeira com o Clinicorp {unit === "todas" ? "· Consolidado" : unit === "salto" ? "· Salto de Pirapora" : "· Sorocaba"}</h3>
            <p className="mt-1 text-sm text-[#718078]">Inclui a régua e as renegociações da unidade no período de vencimento, independentemente da busca e da etapa. Não substitui o relatório oficial enquanto houver sincronização histórica pendente.</p>
          </div>
          <Badge variant="secondary" className="w-fit">Vencimentos até {reconciliation.to ? dateOnly(reconciliation.to) : "período selecionado"}</Badge>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <article className="rounded-2xl border border-[#dce9e0] bg-[#f6faf7] p-4">
            <p className="text-xs font-medium text-[#51695a]">Espelho comparável ao relatório de vencidos {reconciliation.unfinishedHistoricDays > 0 ? "• parcial" : ""}</p>
            <p className="font-display mt-2 text-2xl font-semibold text-[#192820]">{brl(Number(reconciliation.financialReportAmount))}</p>
            <p className="mt-1 text-xs text-[#718078]">{reconciliation.financialReportCount} boletos, incluindo {reconciliation.externalStatusExcludedCount} com status externo em revisão</p>
          </article>
          <article className="rounded-2xl border border-[#efe5cd] bg-[#fffcf4] p-4">
            <p className="text-xs font-medium text-[#776334]">Boletos abertos confirmados na API</p>
            <p className="font-display mt-2 text-2xl font-semibold text-[#192820]">{brl(Number(reconciliation.clinicorpAmount))}</p>
            <p className="mt-1 text-xs text-[#718078]">{reconciliation.clinicorpCount} boletos, sem os títulos com cancelamento externo</p>
          </article>
          <article className="rounded-2xl border border-[#dce9e0] bg-white p-4">
            <p className="text-xs font-medium text-[#51695a]">Liberados para contato nas duas carteiras</p>
            <p className="font-display mt-2 text-2xl font-semibold text-[#192820]">{brl(Number(reconciliation.inCollectionAmount))}</p>
            <p className="mt-1 text-xs text-[#718078]">{reconciliation.inCollectionCount} boletos já elegíveis para cobrança</p>
          </article>
          <article className="rounded-2xl border border-[#e7e8e4] bg-white p-4">
            <p className="text-xs font-medium text-[#51695a]">Em revisão: status externo</p>
            <p className={`font-display mt-2 text-2xl font-semibold ${reconciliation.externalStatusExcludedCount ? "text-[#ac493d]" : "text-[#00884a]"}`}>{brl(Number(reconciliation.externalStatusExcludedAmount))}</p>
            <p className="mt-1 text-xs text-[#718078]">{reconciliation.externalStatusExcludedCount} boletos sem autorização para cobrança automática</p>
          </article>
        </div>
        {(reconciliation.waitingCount > 0 || reconciliation.divergentCount > 0) && (
          <p className="mt-3 rounded-xl border border-[#dbe7e1] bg-[#f8fbf9] p-3 text-sm leading-6 text-[#53665a]">
            <strong>Detalhamento da régua:</strong> aguardando 3 dias úteis: {reconciliation.waitingCount} boleto(s), {brl(Number(reconciliation.waitingAmount))};
            falhas de correspondência interna: {reconciliation.divergentCount} boleto(s), {brl(Number(reconciliation.divergentAmount))}.
          </p>
        )}
        {reconciliation.unfinishedHistoricDays > 0 && (
          <p className="mt-3 rounded-xl border border-[#ecd4ad] bg-[#fffaf0] p-3 text-sm leading-6 text-[#7b5523]" role="status">
            <strong>Conciliação histórica incompleta:</strong> {reconciliation.unfinishedHistoricDays} dia(s) de lançamento no histórico da unidade ainda aguardam processamento ou nova tentativa.
            O valor apresentado é parcial e pode mudar. Não compare com o total do relatório Clinicorp antes de concluir a sincronização e aplicar os mesmos filtros.
          </p>
        )}
        {reconciliation.externalStatusExcludedCount > 0 && (
          <p className="mt-3 rounded-xl border border-[#f2d1ca] bg-[#fff7f5] p-3 text-sm leading-6 text-[#913d32]" role="alert">
            <strong>Conflito de status do Clinicorp:</strong> {reconciliation.externalStatusExcludedCount} boleto(s), totalizando {brl(Number(reconciliation.externalStatusExcludedAmount))},
            têm `ExternalStatus=CANCELED` na API, mas não possuem os indicadores de cancelamento da parcela.
            Esses títulos aparecem no total comparável ao relatório, mas não estão liberados para cobrança.
            O LYRVA mantém a régua bloqueada para eles até a validação da natureza do cancelamento.
          </p>
        )}
        {reconciliation.handledAgreementCount > 0 && (
          <p className="mt-3 rounded-xl border border-[#dbe7e1] bg-[#f6faf8] p-3 text-sm leading-6 text-[#53665a]">
            <strong>Já tratados na régua:</strong> {reconciliation.handledAgreementCount} boleto(s), {brl(Number(reconciliation.handledAgreementAmount))}, encerrado(s) com acordo registrado.
            Ainda constam abertos no espelho da origem, mas não são falhas técnicas de importação. Conferir o acordo antes de qualquer nova cobrança.
          </p>
        )}
        {reconciliation.divergentCount > 0 && (
          <p className="mt-3 rounded-xl border border-[#f2d1ca] bg-[#fff7f5] p-3 text-sm text-[#913d32]" role="alert">
            Atenção: {reconciliation.divergentCount} boleto(s) confirmado(s) no espelho não possuem correspondência operacional válida no LYRVA. Verifique antes de cobrar.
          </p>
        )}
        {reconciliation.notConfirmedCount > 0 && (
          <p className="mt-3 rounded-xl border border-[#eee5d1] bg-[#fffcf4] p-3 text-xs text-[#79643c]">
            {reconciliation.notConfirmedCount} registro(s) antigos, totalizando {brl(Number(reconciliation.notConfirmedAmount))}, não foram reencontrados na consulta à fonte. Não são somados como dívida ativa sem nova confirmação.
          </p>
        )}
        <p className="mt-3 text-xs text-[#87928c]">
          A soma comparável é um cálculo por situação da parcela e não valida automaticamente se o boleto bancário é cobrável. Para conferir no Clinicorp: Boleto, vencimento no mesmo período e títulos vencidos. Origem: espelho do Clinicorp. {reconciliation.lastCheckedAt ? `Última confirmação: ${dateTime(reconciliation.lastCheckedAt)}.` : "Ainda sem confirmação de atualização."}
          {" "}Não é uma consulta em tempo real. {reconciliation.oldestCheckedAt && checkedAt - new Date(reconciliation.oldestCheckedAt).getTime() > 30 * 60_000 ? "Parte dos títulos precisa de nova verificação para confirmar o saldo atual." : "A régua mantém o prazo de três dias úteis."}
        </p>
      </section>
    )}
    {!reconciliation && reconciliationError && (
      <p className="text-sm text-[#95652b]" role="status">Conciliação indisponível: {reconciliationError}. A régua continua funcionando, mas não representa o total financeiro do Clinicorp.</p>
    )}

  </>;
}

function JourneyStep({ number, title, detail, last = false }: { number: string; title: string; detail: string; last?: boolean }) {
  return <div className="relative flex gap-3">{!last && <span className="absolute left-[15px] top-8 h-8 w-px bg-[#dfe6df]" />}<span className="relative z-10 grid size-8 shrink-0 place-items-center rounded-full bg-[#e4f8ee] text-xs font-bold text-[#00884a]">{number}</span><div><p className="text-sm font-semibold text-[#2d3e34]">{title}</p><p className="mt-0.5 text-xs leading-5 text-[#829087]">{detail}</p></div></div>;
}

function CollectionTable({ patients, allByPatient, multiple, onOpen }: {
  patients: CollectionPatient[];
  allByPatient: Map<string, CollectionPatient[]>;
  multiple: boolean;
  onOpen: (id: number) => void;
}) {
  const [visibleCount, setVisibleCount] = useState(COLLECTION_RENDER_BATCH);
  const groups = useMemo(() => Array.from(groupByPatient(patients).values()), [patients]);
  if (!patients.length) return <div className="grid min-h-40 place-items-center p-6 text-sm text-[#52635a]">Nenhum paciente nesta seleção.</div>;
  return <div className="collection-responsive-list divide-y divide-[#e7ebe7]">
    {groups.slice(0, visibleCount).map(rows => {
      const first = rows[0];
      if (!multiple) return <BillRow key={first.id} patient={first} onOpen={onOpen} />;
      const key = patientKey(first);
      const full = allByPatient.get(key) ?? rows;
      const total = summarizePortfolio(full);
      const stages = [...new Set(rows.map(row => row.notice === "none" ? row.status : noticeLabels[row.notice]))];
      return <details key={key} className="group/patient">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-5 py-4 hover:bg-[#f7faf7] focus-visible:outline-offset-[-2px] md:px-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e9f2f3] text-xs font-semibold text-[#397174]">{first.initials}</span>
          <div className="min-w-0 flex-1 basis-40">
            <p className="break-words font-semibold text-[#213128]">{first.name}</p>
            <p className="mt-1 text-xs text-[#52635a]">{first.unit} · {total.count} boletos vencidos · {installmentGroup(total.count)}</p>
          </div>
          <div className="flex max-w-full flex-wrap gap-1 sm:max-w-60">
            {stages.map(label => <Badge key={label} variant="secondary">{label}</Badge>)}
          </div>
          <div className="min-w-0 sm:ml-auto sm:text-right">
            <p className="text-xs text-[#52635a]">{total.unverified ? `Parcial · ${total.unverified} em conferência` : "Total do paciente"}</p>
            <p className="font-semibold tabular-nums text-[#183b32]">{balanceLabel(total)}</p>
            {total.count !== rows.length && <p className="text-xs text-[#52635a]">{rows.length} na seleção · {balanceLabel(summarizePortfolio(rows))}</p>}
          </div>
          <ChevronRight aria-hidden className="ml-auto size-4 shrink-0 text-[#52635a] transition-transform group-open/patient:rotate-90 sm:ml-1" />
        </summary>
        <div className="divide-y border-t bg-[#fafbf9]">
          {rows.map(row => <BillRow key={row.id} patient={row} onOpen={onOpen} />)}
        </div>
      </details>;
    })}
    {visibleCount < groups.length && <div className="flex items-center justify-center p-4">
      <Button type="button" variant="outline" className="rounded-xl" onClick={() => setVisibleCount(count => count + COLLECTION_RENDER_BATCH)}>
        Mostrar mais {Math.min(COLLECTION_RENDER_BATCH, groups.length - visibleCount)} pacientes
      </Button>
    </div>}
  </div>;
}

function BillRow({ patient, onOpen }: { patient: CollectionPatient; onOpen: (id: number) => void }) {
  return <div className="collection-responsive-row">
    <div className="collection-field collection-patient-field">
      {patient.overdueCount > 1 ? <div>
        <p className="text-sm font-semibold text-[#183b32]">Parcela {patient.installmentNumber ?? "—"}</p>
        <p className="mt-1 break-words text-xs text-[#52635a]">{patient.owner}</p>
        {patient.notice !== "none" && <p className="mt-1 text-xs text-[#52635a]">{noticeLabels[patient.notice]}</p>}
      </div> : <>
      <span className="collection-field-label">Paciente</span>
      <div className="flex min-w-0 items-center gap-3"><div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#edf2ed] text-xs font-semibold text-[#365146]">{patient.initials}</div><div className="min-w-0"><p className="truncate font-medium text-[#213128]">{patient.name}</p><p className="mt-0.5 truncate text-xs text-[#849087]">{patient.unit} • Cobrança: {patient.owner}</p><p className="mt-1 text-[11px] font-semibold text-[#6f7d75]">{patient.overdueCount} {patient.overdueCount === 1 ? "boleto vencido" : "boletos vencidos"} · {installmentGroup(patient.overdueCount)}</p></div></div>
      </>}
    </div>
    <div className="collection-field"><span className="collection-field-label">Vencimento</span><p className="text-sm text-[#2c3b33]">{patient.dueDate}</p><p className="mt-1 text-xs text-[#a25f4d]">{patient.delay}</p>
      <p className="mt-1 break-words text-xs font-semibold text-[#496657]">{patient.follow.band}</p>
      {patient.follow.age>90&&<p className="mt-1 text-xs font-medium text-[#8f4b3f]">Recuperação individual</p>}
    </div>
    <div className="collection-field"><span className="collection-field-label">Valor</span><p className="font-semibold tabular-nums text-[#2c3b33]">{patient.amount}</p></div>
    <div className="collection-field"><span className="collection-field-label">Situação</span><div><Badge className={`border-0 font-medium hover:opacity-100 ${stageTone[patient.stage]}`}>{patient.status}</Badge>{patient.lastInteraction ? <p className="mt-2 truncate text-xs font-semibold text-[#52635a]" title={`${patient.lastInteraction.label} · ${patient.lastInteraction.author}`}>{patient.lastInteraction.label} · {patient.lastInteraction.author}</p> : <p className="mt-2 text-xs text-[#98a29c]">{patient.contactOnAnotherBill ? "Contato registrado em outro boleto" : "Sem conversa registrada"}</p>}</div></div>
    <div className="collection-field collection-next-field">
      <span className="collection-field-label">Próxima ação</span>
      <p className="break-words text-sm font-medium leading-5 text-[#405148]">{patient.nextAction}</p>
      {patient.lastDay && <p className="mt-1 break-words text-xs text-[#52635a]">Última cobrança · {patient.lastCharge}</p>}
      {patient.lastInteraction && (
        <p className="mt-1 line-clamp-2 break-words text-base leading-snug text-[#52635a]" title={`Último registro ${patient.lastInteraction.date}: ${patient.lastInteraction.note}`}>
          <span className="font-semibold text-[#2c3b33]">Último registro {patient.lastInteraction.date} ·</span>{" "}
          {patient.lastInteraction.note}
        </p>
      )}
    </div>
    <div className="collection-action-field">
      {patient.eligible && <Button onClick={() => onOpen(patient.id)} variant="outline" size="sm" className="w-full rounded-lg whitespace-nowrap">
        {patient.stage === "protested" ? "Ver histórico" : patient.overdueCount > 1 ? "Abrir ficha" : "Negociar"} <ChevronRight />
      </Button>}
    </div>
  </div>;
}

function ProtestedBlock({ patients, onOpen, loading }: { patients: CollectionPatient[]; onOpen: (id: number) => void; loading: boolean }) {
  if (loading) return <div className="grid min-h-56 place-items-center"><LoaderCircle className="size-5 animate-spin text-[#00BF63]" /></div>;
  if (!patients.length) return <div className="grid min-h-56 place-items-center p-6 text-center"><div><div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#fae8e3] text-[#9b4d3e]"><ShieldAlert className="size-5" /></div><p className="mt-4 font-medium text-[#405148]">Nenhum paciente protestado</p><p className="mt-1 text-sm text-[#87928c]">Os títulos protestados ficarão reunidos neste bloco.</p></div></div>;
  return <div className="grid gap-4 p-5 md:grid-cols-2 md:p-6">{patients.map((patient) => <article key={patient.id} className="rounded-[20px] border border-[#efd7d0] bg-[#fffafa] p-5"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold text-[#402d28]">{patient.name}</p><p className="mt-1 text-xs text-[#9b766c]">{patient.unit} • {patient.protestedAt ?? "Protesto registrado"}</p></div><Badge className="bg-[#fae8e3] text-[#934c3e] hover:bg-[#fae8e3]">Protestado</Badge></div><div className="mt-5 flex items-end justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.1em] text-[#a09089]">Valor em aberto</p><p className="mt-1 font-display text-xl font-semibold text-[#402d28]">{patient.amount}</p></div><Button onClick={() => onOpen(patient.id)} variant="outline" size="sm" className="border-[#e6cfc8] bg-white text-[#75483e] hover:bg-[#fff5f1]">Ver histórico</Button></div></article>)}</div>;
}

function NegotiationSheet({ patient, onClose, onRegistered, linked, events, onNoticeChange }: {
  linked?: LinkedAgreement;
  patient: CollectionPatient | null;
  onClose: () => void;
  onRegistered: (patient: CollectionPatient) => Promise<void>;
  events?: CollectionNotice[];
  onNoticeChange: () => void;
}) {
  const { verification, retry: retryVerification } = useClinicorpCaseVerification(patient?.id ?? null);
  const [note, setNote] = useState("");
  const [editor, setEditor] = useState<string>();
  const [outcome, setOutcome] = useState("contact");
  const [channel,setChannel]=useState("");
  const contactRequired=outcome!=="protest" && outcome!=="renegotiated";
  const allowDate=contactRequired && outcome!=="payment";
  const [nextDate, setNextDate] = useState("");
  const [listening, setListening] = useState(false);
  const [saving, setSaving] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const verified = verification.state === "ready" ? verification : null;
  const verificationMessages = {
    checking: "Conferindo o boleto no Clinicorp…",
    missing_reference: "A referência deste boleto ainda está pendente no Clinicorp.",
    closed: "Este boleto saiu da régua de cobrança.",
    slow: "O Clinicorp ainda está conferindo este boleto. A tela continua acompanhando.",
    failed: "Não foi possível conferir o boleto agora.",
  };

  const stopListening = () => {
    try { recognitionRef.current?.stop(); } catch { /* reconhecimento já encerrado */ }
    recognitionRef.current = null;
    setDictationActive(false);
    setListening(false);
  };

  useEffect(() => () => setDictationActive(false), []);

  const toggleListening = async () => {
    if (listening) { stopListening(); return; }
    if (!window.isSecureContext) {
      toast.error("O microfone precisa de uma conexão segura", { description: "Abra o LYVRA pelo endereço HTTPS oficial." });
      return;
    }

    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      toast.info("Este navegador não oferece transcrição por voz", { description: "No Chrome ou Edge o botão de ditado funciona diretamente. Você também pode usar o ditado do Windows com Win + H dentro do campo." });
      return;
    }

    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
      }
    } catch {
      toast.error("Permissão do microfone bloqueada", { description: "Libere o microfone para este site nas permissões do navegador e tente novamente." });
      return;
    }

    const isOpera = /OPR\//.test(navigator.userAgent);
    let useLocalRecognition = false;

    if (Recognition.available) {
      try {
        const availability = await Recognition.available({ langs: ["pt-BR"], processLocally: true });
        if (availability === "available") {
          useLocalRecognition = true;
        } else if ((availability === "downloadable" || availability === "downloading") && Recognition.install) {
          toast.info("Preparando o ditado em português", { description: "Na primeira vez o navegador pode baixar o pacote de voz." });
          useLocalRecognition = await Recognition.install({ langs: ["pt-BR"], processLocally: true });
        }
      } catch {
        useLocalRecognition = false;
      }
    }

    if (isOpera && !useLocalRecognition && !Recognition.available) {
      toast.info("O Opera não liberou o reconhecimento local", { description: "O microfone funciona, mas esta versão do Opera pode não entregar a transcrição. O LYVRA ainda tentará o reconhecimento disponível." });
    }

    const recognition = new Recognition();
    recognition.lang = "pt-BR";
    recognition.continuous = false;
    recognition.interimResults = true;
    if (useLocalRecognition && "processLocally" in recognition) recognition.processLocally = true;

    const noteBeforeDictation = note.trim();
    let receivedTranscript = false;
    recognition.onresult = (event) => {
      const pieces: string[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const transcript = event.results[index][0]?.transcript?.trim();
        if (transcript) pieces.push(transcript);
      }
      const spoken = pieces.join(" ").trim();
      if (spoken) {
        receivedTranscript = true;
        setNote(`${noteBeforeDictation}${noteBeforeDictation ? " " : ""}${spoken}`);
      }
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      setDictationActive(false);
      setListening(false);
      if (!receivedTranscript && isOpera) {
        toast.info("O Opera encerrou o áudio sem devolver texto", { description: "Toque novamente no microfone. Se o pacote local estiver disponível, o LYVRA passa a usá-lo automaticamente." });
      }
    };
    recognition.onerror = (event) => {
      recognitionRef.current = null;
      setDictationActive(false);
      setListening(false);
      const code = event?.error ?? "unknown";
      const descriptions: Record<string, string> = {
        "not-allowed": "O navegador bloqueou o microfone. Libere a permissão do site e tente novamente.",
        "service-not-allowed": "O serviço de transcrição foi bloqueado pelo navegador. Tente Chrome ou Edge.",
        "audio-capture": "Nenhum microfone disponível foi encontrado neste computador.",
        "no-speech": "Não ouvi fala. Toque no microfone e fale novamente.",
        "network": "A transcrição por voz perdeu a conexão. Tente novamente.",
        "language-not-supported": "O português ainda não está disponível para reconhecimento local neste navegador.",
      };
      toast.error("Não consegui transcrever o áudio", { description: descriptions[code] ?? "Confira o microfone e a permissão do navegador e tente novamente." });
    };

    try {
      recognitionRef.current = recognition;
      setDictationActive(true);
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setDictationActive(false);
      setListening(false);
      toast.error("O ditado não pôde ser iniciado", { description: "Feche qualquer gravação de voz aberta e tente novamente." });
    }
  };

  const register = async () => {
    if (saving) return;
    if (!verified) return;
    if (performance.now() >= verified.expiresAt) { retryVerification(); return; }
    if (patient && outcome === "renegotiated") {
      stopListening();
      setEditor(linked?.id ?? "c:" + patient.id);
      return;
    }
    if (contactRequired && !channel) { toast.info("Selecione o canal do contato."); return; }
    if (!patient || !note.trim()) { toast.info("Conte o que foi negociado antes de registrar."); return; }
    if (note.trim().length < 2) { toast.info("Descreva o que aconteceu no contato."); return; }
    if (outcome === "promise" && !nextDate) { toast.info("Escolha a data combinada para o pagamento."); return; }
    setSaving(true);
    const unconfirmedDescription = "Sua observação continua aqui. Confira a conexão e o histórico antes de tentar novamente.";
    try {
      const nextActionAt = allowDate && nextDate ? new Date(`${nextDate}T09:00:00-03:00`).toISOString() : null;
      const { error } = await getSupabaseBrowserClient().rpc("register_collection_interaction", {
        p_case_id: patient.id,
        p_outcome: outcome === "no-contact" ? "no_contact" : outcome,
        p_notes: note.trim(),
        p_next_action_at: nextActionAt,
        p_channel: contactRequired ? channel : "system",
      });
      if (error?.code === "55000") {
        retryVerification();
        toast.info("Conferindo o boleto novamente", { description: "Sua observação continua aqui." });
        return;
      }
      if (error) {
        const description = error.code === "22023" || error.code === "42501"
          ? error.message
          : unconfirmedDescription;
        toast.error("Não foi possível confirmar o registro da negociação", { description });
        return;
      }
    } catch {
      toast.error("Não foi possível confirmar o registro da negociação", {
        description: unconfirmedDescription,
      });
      return;
    } finally { setSaving(false); }

    const formattedDate = nextDate ? dateOnly(nextDate) : "";
    const successDescription = outcome === "promise"
      ? `Retorno criado para ${formattedDate}.`
      : outcome === "payment"
        ? "Pagamento informado. Em títulos do Clinicorp, a baixa acontece somente após a confirmação da integração."
        : outcome === "negotiation"
          ? "Contato registrado. Acompanhe a proposta em Renegociações."
          : "O histórico real do paciente foi atualizado.";
    toast.success("Atualização registrada", { description: successDescription });
    setNote(""); setNextDate(""); setChannel(""); setOutcome("contact"); stopListening();
    onClose();
    void onRegistered(patient);
  };

  if (editor && patient) return <RenegotiationEditor id={editor} initialAction="close" initialNote={note}
    onClose={() => setEditor(undefined)} onSaved={() => {
      setEditor(undefined);
      onClose();
      void onRegistered(patient);
    }} />;
  return <Sheet open={Boolean(patient)} onOpenChange={(open) => { if (!open && !saving) { stopListening(); onClose(); } }}><SheetContent className="w-full gap-0 border-l-[#dfe5df] p-0 sm:max-w-[640px]">{patient && <><SheetHeader className="border-b border-[#e6ebe6] px-5 py-5 pr-12 md:px-6"><div className="flex items-center gap-3"><div className="grid size-11 place-items-center rounded-2xl bg-[#e4f8ee] text-sm font-bold text-[#16734a]">{patient.initials}</div><div className="min-w-0"><SheetTitle className="font-display text-xl text-[#192820]">{patient.name}</SheetTitle><SheetDescription>{patient.unit} • {patient.phone}</SheetDescription></div></div></SheetHeader><ScrollArea className="min-h-0 flex-1"><div className="space-y-6 px-5 py-5 md:px-6">{linked && <div role="alert" className="space-y-2 rounded-xl bg-[#fae8e3] p-4 text-sm text-[#843a2d]">
      <p><strong>Boleto já renegociado.</strong> {linked.late ? "Há parcelas em atraso neste acordo. " : ""}Não é possível renegociá-lo outra vez.</p>
      <Button size="sm" variant="outline" onClick={() => { stopListening(); setEditor(linked.id); }}>Consultar acordo</Button>
    </div>}<section className="grid grid-cols-2 gap-2 sm:grid-cols-3"><MiniDetail label="Em aberto" value={verified ? brl(verified.amount) : verification.state === "closed" ? "—" : "Em conferência"} /><MiniDetail label="Vencimento" value={verified ? dateOnly(verified.dueDate) : patient.dueDate} /><MiniDetail label="Atraso" value={verified ? daysLate(verified.dueDate) : patient.delay} danger /></section>
      <CollectionReview key={patient.id} caseId={patient.id} />
      <CollectionSchedule due={patient.dueDateIso} eligibleAt={patient.eligibleAt} step={patient.follow.step} action={patient.nextAction}/>
      {events && <CollectionNotices caseId={patient.id} events={events}
        verified={Boolean(verified)} protested={patient.stage === "protested" || patient.notice === "protested"}
        onSaved={onNoticeChange} onStale={() => { retryVerification(); onNoticeChange(); }} />}
      <section><div className="flex items-center justify-between"><div><p className="eyebrow">HISTÓRICO DA NEGOCIAÇÃO</p><h3 className="font-display mt-1 text-lg font-semibold text-[#23342b]">Tudo que já foi conversado</h3></div><History className="size-5 text-[#829087]" /></div><div className="mt-5 space-y-5">{patient.history.map((entry, index) => <div key={entry.id} className="relative flex gap-3">{index < patient.history.length - 1 && <span className="absolute left-[15px] top-8 h-[calc(100%+4px)] w-px bg-[#dfe6df]" />}<span className={`relative z-10 grid size-8 shrink-0 place-items-center rounded-full ${entry.author === "LYVRA" ? "bg-[#edf2ed] text-[#627169]" : "bg-[#e4f8ee] text-[#00884a]"}`}>{entry.author === "LYVRA" ? <Clock3 className="size-3.5" /> : <UserRoundCheck className="size-3.5" />}</span><div className="min-w-0 flex-1 rounded-2xl border border-[#e6ebe6] bg-[#fbfcfa] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-[#405148]">{entry.author} • {entry.channel}</p><span className="text-[10px] text-[#929c96]">{entry.date}</span></div><p className="mt-2 text-sm leading-6 text-[#65736b]">{entry.text}</p></div></div>)}</div></section><section className="rounded-[22px] border border-[#dfe6df] bg-white p-4 md:p-5"><div className="flex items-start justify-between gap-3"><div><p className="eyebrow">NOVA ATUALIZAÇÃO</p><h3 className="font-display mt-1 text-lg font-semibold text-[#23342b]">Registrar negociação</h3>{verification.state !== "ready" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p role="status" className="text-xs text-[#8a651f]">{verificationMessages[verification.state]}</p>
          {["slow", "failed", "missing_reference"].includes(verification.state) && (
            <Button type="button" variant="outline" size="sm" onClick={retryVerification}>Tentar novamente</Button>
          )}
        </div>
      )}</div>{listening && <Badge className="animate-pulse bg-[#fae8e3] text-[#9b4d3e] hover:bg-[#fae8e3]"><span className="mr-1.5 size-1.5 rounded-full bg-[#c25e4c]" />Ouvindo</Badge>}</div>
      {contactRequired && <label className="mt-4 grid gap-1.5 text-xs font-semibold text-[#53645a]">Canal do contato
        <select required disabled={saving} value={channel} onChange={e=>setChannel(e.target.value)}
          className="h-10 rounded-xl border border-[#dbe4de] bg-white px-2 text-sm font-normal text-[#213e33]">
          <option value="">Selecione o canal</option>
          {Object.entries(contactChannels).map(([key,text])=><option key={key} value={key}>{text}</option>)}
        </select>
      </label>}
      {outcome==="protest" && <p className="mt-3 rounded-xl bg-[#fff6e3] p-3 text-sm text-[#73511d]">Registre somente um protesto já confirmado após a revisão documental, contratual e jurídica. Este registro não envia o título.</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="collection-outcome" className="text-xs font-semibold text-[#53645a]">Resultado do contato</Label><Select value={outcome} onValueChange={setOutcome}><SelectTrigger id="collection-outcome" className="h-10 w-full rounded-xl"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="contact">Aguardando resposta</SelectItem><SelectItem disabled={Boolean(linked)} value="negotiation">Em negociação</SelectItem><SelectItem value="promise">Promessa de pagamento</SelectItem><SelectItem value="payment">Pagamento informado</SelectItem><SelectItem disabled={Boolean(linked)} value="renegotiated">Renegociação concluída</SelectItem><SelectItem value="no-contact">{channel==="call"?"Não atendeu":"Tentativa sem contato"}</SelectItem>{!events && <SelectItem value="protest">Título protestado</SelectItem>}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="collection-date" className="text-xs font-semibold text-[#53645a]">Próxima data combinada</Label><Input id="collection-date" type="date" value={nextDate} onChange={(event) => setNextDate(event.target.value)} className="h-10 rounded-xl shadow-none" disabled={!allowDate} /></div></div><div className={`mt-4 overflow-hidden rounded-[20px] border bg-[#fafbf9] transition ${listening ? "border-[#00BF63] ring-3 ring-[#00BF63]/10" : "border-[#dfe5df]"}`}><Textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Escreva o que foi negociado ou toque no microfone para falar…" className="min-h-28 resize-none border-0 bg-transparent px-4 py-4 shadow-none focus-visible:ring-0" /><div className="flex items-center justify-between gap-3 border-t border-[#e6ebe6] px-3 py-2"><div className="flex items-center gap-2"><Button type="button" onClick={toggleListening} variant={listening ? "default" : "ghost"} size="icon" className={`rounded-full ${listening ? "bg-[#c85d4b] text-white hover:bg-[#b64f3e]" : "bg-white text-[#35483e] shadow-sm hover:bg-[#eef5ef]"}`} aria-label={listening ? "Parar gravação" : "Ditar observação"}>{listening ? <Square className="size-3.5 fill-current" /> : <Mic className="size-4" />}</Button><span className="hidden text-[11px] text-[#89958e] sm:inline">{listening ? "Fale agora. Toque para parar." : "Ditar observação"}</span></div><Button type="button" onClick={() => void register()} disabled={saving || !verified || (contactRequired&&!channel) || Boolean(linked && ["negotiation","renegotiated"].includes(outcome))} size="sm" className="rounded-xl bg-[#00BF63] font-semibold text-[#10221f] hover:bg-[#00d56e]">{saving ? <LoaderCircle className="animate-spin" /> : <>{outcome === "renegotiated" ? "Conferir acordo" : "Registrar"} <Send /></>}</Button></div></div><p className="mt-3 flex items-center gap-2 text-[11px] leading-5 text-[#8a958e]"><CircleAlert className="size-3.5 shrink-0" />A voz é transcrita antes de salvar. O registro final fica permanente no histórico.</p></section></div></ScrollArea></>}</SheetContent></Sheet>;
}

function MiniDetail({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return <div className="rounded-2xl border border-[#e5eae5] bg-[#fafbf9] p-3"><p className="text-[9px] font-bold uppercase tracking-[.1em] text-[#909a94]">{label}</p><p className={`mt-1 break-words text-sm font-semibold ${danger ? "text-[#a25f4d]" : "text-[#304138]"}`}>{value}</p></div>;
}
