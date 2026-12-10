"use client";

import { useEffect, useState, type FormEvent } from "react";
import { LoaderCircle, PenLine, Plus } from "lucide-react";
import { toast } from "sonner";

import { AttendancePriceCalculator, FixedPriceFields, normalizePayItemName } from "@/components/professional-pay-calculator";
import { ProfessionalPaySignature } from "@/components/professional-pay-signature";
import { FinanceReportButton } from "@/components/finance-report-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  attendanceLabels,
  formatAttendanceDay,
  formatPayAmount,
  isAttendanceSaturday,
  payCents,
  payMonthDays,
  payToday,
  pricedAttendanceTotal,
  serviceLabels,
} from "@/lib/professional-pay";
import { comparePersonNames } from "@/lib/person-name-order";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Database, Json, ProfessionalAttendance, ProfessionalAttendancePriceItem, ProfessionalPayMode, ProfessionalPayUnit } from "@/lib/supabase/database.types";

type Profile = Database["public"]["Tables"]["professional_pay_profiles"]["Row"];
type Rule = Database["public"]["Tables"]["professional_pay_rules"]["Row"];
type History = Database["public"]["Tables"]["professional_attendance_history"]["Row"];
type AttendanceAction = Database["public"]["Functions"]["save_professional_attendance"]["Args"]["p_action"];
type MonthData = { profiles: Profile[]; rows: ProfessionalAttendance[] };
type AttendanceTotals = { pending: number; validated: number; paid: number; awaitingApproval: number };

const selectClass = "h-9 w-full rounded-md border border-input bg-white px-3 text-sm";
const emptyTotals: AttendanceTotals = { pending: 0, validated: 0, paid: 0, awaitingApproval: 0 };
const statusClasses = {
  pending: "border-amber-200 bg-amber-50 text-amber-900",
  validated: "border-sky-200 bg-sky-50 text-sky-900",
  paid: "border-emerald-200 bg-emerald-50 text-emerald-900",
  cancelled: "border-stone-200 bg-stone-100 text-stone-700",
};
const historyDate = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const dateLabel = (date: string) => date.split("-").reverse().join("/");
const editableAmount = (cents: number | null | undefined) => cents == null ? "" : (cents / 100).toFixed(2).replace(".", ",");
const awaitsApproval = (row: ProfessionalAttendance) => row.status === "validated" && !row.approved_at;

function attendanceStatusLabel(row: ProfessionalAttendance) {
  if (awaitsApproval(row)) return "Aguardando aprovação";
  if (row.status === "pending") {
    if (row.tablet_signed_at) return "Presença confirmada";
    if (!row.professional_signed) return "Aguardando assinatura";
  }
  return attendanceLabels[row.status];
}

function attendanceSignatureLabel(row: ProfessionalAttendance) {
  const signatures = Number(row.professional_signed) + Number(row.finance_signed) + " de 2";
  return row.tablet_signed_at && row.status !== "cancelled" ? signatures + " · Tablet" : signatures;
}

function failMessage(error: unknown) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "Tente novamente em instantes.";
}

async function listMonth(unitId: number, month: string): Promise<MonthData> {
  const supabase = getSupabaseBrowserClient();
  const days = payMonthDays(month);
  const profiles: Profile[] = [];
  const rows: ProfessionalAttendance[] = [];
  const pageSize = 500;

  const loadProfiles = async () => {
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase.from("professional_pay_profiles").select("*")
        .eq("unit_id", unitId).order("name").order("id").range(offset, offset + pageSize - 1);
      if (error) throw error;
      profiles.push(...data);
      if (data.length < pageSize) return;
    }
  };
  const loadRows = async () => {
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase.from("professional_attendance").select("*")
        .eq("unit_id", unitId).gte("work_date", days[0]).lte("work_date", days[days.length - 1])
        .order("id").range(offset, offset + pageSize - 1);
      if (error) throw error;
      rows.push(...data);
      if (data.length < pageSize) return;
    }
  };
  await Promise.all([loadProfiles(), loadRows()]);
  return { profiles: profiles.sort((left, right) => comparePersonNames(left.name, right.name)), rows };
}

async function readRule(unitId: number, professionalId: number, workDate?: string) {
  let query = getSupabaseBrowserClient().from("professional_pay_rules").select("*")
    .eq("unit_id", unitId).eq("professional_id", professionalId);
  if (workDate) query = query.lte("effective_from", workDate);
  const { data, error } = await query.order("effective_from", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

function Status({ row }: { row?: ProfessionalAttendance }) {
  if (!row) return <span className="text-muted-foreground">Em branco</span>;
  const variant = awaitsApproval(row) ? "pending" : row.status === "pending" && row.tablet_signed_at ? "paid" : row.status;
  return <Badge variant="outline" className={statusClasses[variant]}>
    {attendanceStatusLabel(row)}
  </Badge>;
}

export function ProfessionalPayView({ units }: { units: ProfessionalPayUnit[] }) {
  const [unitId, setUnitId] = useState(units[0]?.id);
  const [month, setMonth] = useState(() => payToday().slice(0, 7));
  const [showAll, setShowAll] = useState(false);
  const unit = units.find((item) => item.id === unitId) ?? units[0];
  if (!unit) return null;

  return (
    <div className="space-y-5">
      <section className="surface-card flex flex-wrap gap-4 rounded-[24px] p-5">
        <div className="w-full space-y-1.5 sm:w-56">
          <Label htmlFor="professional-pay-unit">Unidade</Label>
          <select id="professional-pay-unit" className={selectClass} value={unit.id} onChange={(event) => setUnitId(Number(event.target.value))}>
            {units.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
        <div className="w-full space-y-1.5 sm:w-48">
          <Label htmlFor="professional-pay-month">Competência</Label>
          <Input id="professional-pay-month" type="month" value={month} min="2000-01" max={payToday().slice(0, 7)}
            onChange={(event) => {
              const value = event.target.value;
              if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= "2000-01" && value <= payToday().slice(0, 7)) setMonth(value);
            }} />
        </div>
      </section>
      <MonthlyAttendance key={unit.id + ":" + month} unit={unit} month={month} showAll={showAll} setShowAll={setShowAll} />
    </div>
  );
}

function MonthlyAttendance({ unit, month, showAll, setShowAll }: {
  unit: ProfessionalPayUnit; month: string; showAll: boolean; setShowAll: (value: boolean) => void;
}) {
  const [data, setData] = useState<MonthData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [professionalId, setProfessionalId] = useState<number>();
  const [showArchived, setShowArchived] = useState(false);
  const [ruleDialog, setRuleDialog] = useState<"new" | "edit" | null>(null);
  const [archiveDialog, setArchiveDialog] = useState(false);
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [signingDate, setSigningDate] = useState<string | null>(null);
  const openProfessional = (id: number) => {
    setProfessionalId(id);
    setShowAll(false);
  };
  const refresh = () => {
    setLoading(true);
    setError("");
    setReload((value) => value + 1);
  };

  useEffect(() => {
    let active = true;
    void listMonth(unit.id, month).then(
      (result) => { if (active) setData(result); },
      () => { if (active) setError("Não foi possível carregar a folha desta unidade."); },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [unit.id, month, reload]);

  if (loading) return <div role="status" className="surface-card flex items-center gap-3 rounded-[24px] p-5"><LoaderCircle className="size-4 animate-spin" /> Carregando folha de ponto…</div>;
  if (error || !data) {
    return <section role="alert" className="surface-card flex flex-wrap items-center gap-3 rounded-[24px] p-5">
      {error} <Button variant="outline" size="sm" onClick={refresh}>Tentar novamente</Button>
    </section>;
  }

  const visibleProfiles = data.profiles.filter((item) => Boolean(item.archived_at) === showArchived);
  const hasArchived = data.profiles.some((item) => Boolean(item.archived_at));
  const professional = showAll ? undefined : (visibleProfiles.find((item) => item.id === professionalId) ?? visibleProfiles[0]);
  const rowsByDate = new Map<string, ProfessionalAttendance>();
  const totals = { ...emptyTotals };
  const totalsByProfessional = new Map<number, AttendanceTotals>();
  for (const row of data.rows) {
    if (row.professional_id === professional?.id) rowsByDate.set(row.work_date, row);
    if (row.status === "cancelled") continue;
    const value = row.status === "pending" ? 1 : (row.amount_cents ?? 0);
    totals[row.status] += value;
    const subtotal = totalsByProfessional.get(row.professional_id) ?? { ...emptyTotals };
    subtotal[row.status] += value;
    if (awaitsApproval(row)) {
      totals.awaitingApproval += value;
      subtotal.awaitingApproval += value;
    }
    totalsByProfessional.set(row.professional_id, subtotal);
  }
  const professionalTotals = professional ? (totalsByProfessional.get(professional.id) ?? emptyTotals) : emptyTotals;
  const summaryCards = [
    { label: "Pendentes de conferência", value: totals.pending, awaitingApproval: 0 },
    { label: "A pagar na unidade", value: formatPayAmount(totals.validated), awaitingApproval: totals.awaitingApproval },
    ...(professional ? [{ label: "A pagar para o profissional", value: formatPayAmount(professionalTotals.validated), awaitingApproval: professionalTotals.awaitingApproval }] : []),
    { label: "Pago na unidade", value: formatPayAmount(totals.paid), awaitingApproval: 0 },
  ];
  const today = payToday();

  function attendanceReport() {
    const scope = showArchived ? "Profissionais arquivados" : "Profissionais ativos";
    const range = `${unit.name} · Competência ${month.split("-").reverse().join("/")} · ${scope}`;
    if (professional) {
      return {
        title: "Folha de ponto mensal",
        subtitle: `${range} · ${professional.name}`,
        columns: ["Dia", "Serviço", "Assinaturas", "Situação", "Valor"],
        rows: payMonthDays(month).map(date => {
          const row = rowsByDate.get(date);
          return [dateLabel(date), row ? serviceLabels[row.service_kind] : "—",
            row ? attendanceSignatureLabel(row) : "—",
            row ? attendanceStatusLabel(row) : "Em branco",
            row?.amount_cents != null ? formatPayAmount(row.amount_cents) : "—"];
        }),
        filename: `LYVRA-ponto-${unit.id}-${professional.id}-${month}.pdf`,
      };
    }
    return {
      title: "Diárias por profissional",
      subtitle: range,
      columns: ["Profissional", "Dias pendentes", "A pagar", "Aguardando aprovação (incluído em A pagar)", "Pago"],
      rows: visibleProfiles.map(person => {
        const subtotal = totalsByProfessional.get(person.id) ?? emptyTotals;
        return [person.name, String(subtotal.pending), formatPayAmount(subtotal.validated),
          formatPayAmount(subtotal.awaitingApproval), formatPayAmount(subtotal.paid)];
      }),
      filename: `LYVRA-diarias-${unit.id}-${month}.pdf`,
    };
  }

  return (
    <>
      <dl aria-label="Totais de diárias na competência" className={"grid gap-3 " + (professional ? "sm:grid-cols-2 xl:grid-cols-4" : "sm:grid-cols-3")}>
        {summaryCards.map((item) => (
          <div key={item.label} className="surface-card rounded-[20px] p-4">
            <dt className="text-sm text-muted-foreground">{item.label}</dt>
            <dd className="mt-1">
              <span className="font-display text-xl font-semibold tabular-nums">{item.value}</span>
              {item.awaitingApproval > 0 && <span className="block text-xs text-muted-foreground">{formatPayAmount(item.awaitingApproval)} aguardando aprovação</span>}
            </dd>
          </div>
        ))}
      </dl>
      <section className="surface-card overflow-hidden rounded-[24px]">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b p-5">
          {visibleProfiles.length > 0 ? (
            <div className="w-full space-y-1.5 sm:w-64">
              <Label htmlFor="professional-pay-profile">{showArchived ? "Profissional arquivado" : "Profissional"}</Label>
              <select id="professional-pay-profile" className={selectClass} value={showAll ? "all" : professional?.id}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "all") setShowAll(true);
                  else openProfessional(Number(value));
                }}>
                <option value="all">Todos</option>
                {visibleProfiles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              {professional && <p className="text-xs text-muted-foreground">Pago para o profissional {formatPayAmount(professionalTotals.paid)}</p>}
            </div>
          ) : <p className="text-sm text-muted-foreground">{showArchived ? "Nenhum profissional arquivado nesta unidade." : "Nenhum profissional ativo nesta unidade."}</p>}
          <div className="flex flex-wrap gap-2">
            {!showArchived && visibleProfiles.length > 0 && month === today.slice(0, 7)
              && <Button variant="outline" onClick={() => setSigningDate(payToday())}><PenLine /> Assinar diária</Button>}
            <FinanceReportButton report={attendanceReport} />
            {(hasArchived || showArchived) && <Button variant="outline" onClick={() => {
              setShowArchived(!showArchived);
              setProfessionalId(undefined);
            }}>{showArchived ? "Profissionais ativos" : "Arquivados"}</Button>}
            {professional && <Button variant="outline" onClick={() => setArchiveDialog(true)}>{showArchived ? "Reativar profissional" : "Arquivar profissional"}</Button>}
            {!showArchived && professional && <Button variant="outline" onClick={() => setRuleDialog("edit")}>Regra de remuneração</Button>}
            {!showArchived && <Button onClick={() => setRuleDialog("new")}><Plus /> Cadastrar profissional</Button>}
          </div>
        </div>
        {showAll && visibleProfiles.length > 0 && (
          <Table className="min-w-[580px]" aria-label="Resumo de diárias por profissional">
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-5">Profissional</TableHead>
                <TableHead className="text-right">Dias pendentes</TableHead>
                <TableHead className="text-right">A pagar</TableHead>
                <TableHead className="text-right">Pago</TableHead>
                <TableHead className="pr-5 text-right"><span className="sr-only">Ação</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleProfiles.map((profile) => {
                const subtotal = totalsByProfessional.get(profile.id) ?? emptyTotals;
                return <TableRow key={profile.id}>
                  <TableCell className="pl-5 font-medium">{profile.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{subtotal.pending}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatPayAmount(subtotal.validated)}
                    {subtotal.awaitingApproval > 0 && <span className="block text-xs text-muted-foreground">{formatPayAmount(subtotal.awaitingApproval)} aguardando aprovação</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatPayAmount(subtotal.paid)}</TableCell>
                  <TableCell className="pr-5 text-right">
                    <Button variant="outline" size="sm" aria-label={"Abrir folha de " + profile.name}
                      onClick={() => openProfessional(profile.id)}>Abrir folha</Button>
                  </TableCell>
                </TableRow>;
              })}
            </TableBody>
          </Table>
        )}
        {professional && (
          <Table className="min-w-[630px]">
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-5">Dia</TableHead>
                <TableHead>Assinaturas</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead className="pr-5 text-right"><span className="sr-only">Ação</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payMonthDays(month).map((date) => {
                const row = rowsByDate.get(date);
                return <TableRow key={date}>
                  <TableCell className="pl-5 font-medium">
                    {formatAttendanceDay(date)}
                    {row?.service_kind === "fixed_day" && <span className="block text-xs text-muted-foreground">{row.priced_items[0]?.name ?? "Serviço a confirmar"}</span>}
                  </TableCell>
                  <TableCell>{row ? attendanceSignatureLabel(row) : "—"}</TableCell>
                  <TableCell><Status row={row} /></TableCell>
                  <TableCell className="text-right tabular-nums">{row?.amount_cents ? formatPayAmount(row.amount_cents) : "—"}</TableCell>
                  <TableCell className="pr-5 text-right">
                    {date <= today && (row || !showArchived) && <Button variant="outline" size="sm" aria-label={(row ? "Ver" : "Lançar") + " dia " + dateLabel(date)}
                      onClick={() => setOpenDate(date)}>{row ? "Ver dia" : "Lançar"}</Button>}
                  </TableCell>
                </TableRow>;
              })}
            </TableBody>
          </Table>
        )}
      </section>
      {ruleDialog && <RuleDialog unit={unit} profile={ruleDialog === "edit" ? professional : undefined}
        onClose={() => setRuleDialog(null)} onSaved={(id) => { openProfessional(id); setRuleDialog(null); refresh(); }} />}
      {professional && archiveDialog && <ProfileArchiveDialog unit={unit} profile={professional}
        onClose={() => setArchiveDialog(false)} onSaved={() => {
          setArchiveDialog(false);
          setShowArchived(false);
          setProfessionalId(showArchived ? professional.id : undefined);
          refresh();
        }} />}
      {professional && openDate && <AttendanceDialog unit={unit} profile={professional} date={openDate}
        row={rowsByDate.get(openDate)} onClose={() => { setOpenDate(null); refresh(); }}
        onSaved={() => { setOpenDate(null); refresh(); }} />}
      {signingDate && <AttendanceSignatureDialog unit={unit} date={signingDate} profiles={visibleProfiles}
        initialProfessionalId={professional?.id} rows={data.rows}
        onClose={() => setSigningDate(null)} onSaved={() => { setSigningDate(null); refresh(); }} />}
    </>
  );
}

function AttendanceSignatureDialog({ unit, date, profiles, rows, initialProfessionalId, onClose, onSaved }: {
  unit: ProfessionalPayUnit; date: string; profiles: Profile[]; rows: ProfessionalAttendance[];
  initialProfessionalId?: number; onClose: () => void; onSaved: () => void;
}) {
  const [professionalId, setProfessionalId] = useState(initialProfessionalId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const profile = profiles.find((item) => item.id === professionalId);
  const row = rows.find((item) => item.professional_id === professionalId && item.work_date === date);
  const signed = Boolean(row?.tablet_signed_at);
  const closed = Boolean(row && row.status !== "pending");

  async function sign(signatureDataUrl: string) {
    if (!profile || signed || closed || busy) return;
    setError("");
    setBusy(true);
    try {
      const { error: saveError } = await getSupabaseBrowserClient().rpc("record_professional_attendance_signature", {
        p_unit_id: unit.id,
        p_professional_id: profile.id,
        p_work_date: date,
        p_signature_data_url: signatureDataUrl,
      });
      if (saveError) throw saveError;
      setConfirmed(true);
    } catch (saveError) {
      setError(failMessage(saveError));
    } finally {
      setBusy(false);
    }
  }

  const close = confirmed ? onSaved : onClose;
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }}>
      <DialogContent className="h-dvh max-h-dvh max-w-none content-start overflow-y-auto rounded-none sm:max-w-none" showCloseButton={!busy && !confirmed}>
        <div className="mx-auto w-full max-w-2xl space-y-5 py-5 sm:py-10">
          <DialogHeader>
            <DialogTitle>{confirmed ? "Presença confirmada" : "Assinar diária"}</DialogTitle>
            <DialogDescription>{dateLabel(date)} · {unit.name}</DialogDescription>
          </DialogHeader>
          {confirmed ? (
            <>
              <p className="text-sm" role="status">A assinatura de {profile?.name} foi registrada na folha de hoje.</p>
              <Button type="button" onClick={close}>Concluir</Button>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="professional-pay-signing-profile">Profissional</Label>
                <select id="professional-pay-signing-profile" className={selectClass} value={professionalId ?? ""} disabled={busy}
                  onChange={(event) => {
                    setProfessionalId(event.target.value ? Number(event.target.value) : undefined);
                    setError("");
                  }}>
                  <option value="">Selecione o profissional</option>
                  {profiles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </div>
              {profile && (closed || signed) && <p role="status" className="text-sm text-muted-foreground">
                {row?.status === "cancelled" ? "O lançamento de hoje está cancelado."
                  : signed ? "A presença de hoje já foi confirmada no tablet."
                    : "O lançamento de hoje já foi conferido."}
              </p>}
              {profile && !signed && !closed && <ProfessionalPaySignature key={profile.id} professionalName={profile.name}
                dateLabel={dateLabel(date)} unitLabel={unit.name} isSubmitting={busy} onSubmit={sign} onCancel={onClose} />}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProfileArchiveDialog({ unit, profile, onClose, onSaved }: {
  unit: ProfessionalPayUnit; profile: Profile; onClose: () => void; onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reactivating = Boolean(profile.archived_at);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { error: requestError } = await getSupabaseBrowserClient().rpc("set_professional_pay_profile_archived", {
        p_unit_id: unit.id,
        p_professional_id: profile.id,
        p_archived: !reactivating,
      });
      if (requestError) throw requestError;
      toast.success(reactivating ? "Profissional reativado" : "Profissional arquivado");
      onSaved();
    } catch (cause) {
      setError(failMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{reactivating ? "Reativar profissional" : "Arquivar profissional"}</DialogTitle>
        <DialogDescription>{profile.name} · {unit.name}</DialogDescription>
      </DialogHeader>
      <p className="text-sm">{reactivating
        ? "O cadastro voltará à lista de profissionais ativos desta unidade."
        : "O cadastro sairá da lista ativa. Os lançamentos existentes ficam disponíveis em Arquivados."}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={onClose}>Voltar</Button>
        <Button disabled={busy} onClick={() => void save()}>{busy ? "Salvando…" : reactivating ? "Confirmar reativação" : "Confirmar arquivamento"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

function RuleDialog({ unit, profile, onClose, onSaved }: {
  unit: ProfessionalPayUnit; profile?: Profile; onClose: () => void; onSaved: (id: number) => void;
}) {
  const [mode, setMode] = useState<ProfessionalPayMode>("daily");
  const [previous, setPrevious] = useState<Rule | null>(null);
  const [loading, setLoading] = useState(Boolean(profile));
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const profileId = profile?.id;

  useEffect(() => {
    if (!profileId) return;
    let active = true;
    void readRule(unit.id, profileId).then((rule) => {
      if (active) {
        setPrevious(rule);
        if (rule) setMode(rule.mode);
      }
    }, () => { if (active) setLoadError("Não foi possível carregar a regra atual."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [unit.id, profileId]);

  async function saveRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const daily = String(fields.get("daily") ?? "");
    const planning = String(fields.get("planning") ?? "");
    const saturday = String(fields.get("saturday") ?? "");
    if (mode === "daily" && (!payCents(daily) || (planning.trim() && !payCents(planning)) || (saturday.trim() && !payCents(saturday)))) {
      setSaveError("Informe valores positivos em reais. Use vírgula para os centavos.");
      return;
    }
    const fixedPrices = fields.getAll("fixed-price-amount");
    const priceItems = fields.getAll("fixed-price-name").map((entry, index) => ({
      name: normalizePayItemName(entry.toString()),
      unit_cents: payCents(fixedPrices[index]?.toString() ?? ""),
    }));
    if (mode === "fixed_day" && !priceItems.length) {
      setSaveError("Inclua ao menos um serviço com valor fixo.");
      return;
    }
    if (priceItems.some((item) => item.name.length < 2 || !item.unit_cents)
      || new Set(priceItems.map((item) => item.name.toLowerCase())).size !== priceItems.length) {
      setSaveError("Informe nomes diferentes e valores positivos para os itens.");
      return;
    }
    setBusy(true);
    setSaveError("");
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc("save_professional_pay_rule", {
        p_unit_id: unit.id,
        p_input: {
          professional_id: profile?.id ?? null,
          name: fields.get("name")?.toString() ?? null,
          effective_from: fields.get("effective")?.toString() ?? null,
          mode,
          daily_cents: mode === "daily" ? payCents(daily) : null,
          planning_cents: mode === "daily" ? payCents(planning) : null,
          saturday_cents: mode === "daily" ? payCents(saturday) : null,
          price_items: priceItems,
        },
      });
      if (error) throw error;
      toast.success(profile ? "Nova regra salva" : "Profissional cadastrado");
      onSaved(data);
    } catch (error) {
      setSaveError(failMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{profile ? "Regra de remuneração" : "Cadastrar profissional"}</DialogTitle>
          <DialogDescription>{profile ? profile.name + " · " + unit.name : unit.name}</DialogDescription>
        </DialogHeader>
        {loading && <p role="status" className="text-sm">Carregando regra…</p>}
        {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
        {!loading && !loadError && <form onSubmit={saveRule} className="space-y-4">
          {!profile && <div className="space-y-1.5"><Label htmlFor="pay-profile-name">Nome do profissional</Label>
            <Input name="name" id="pay-profile-name" minLength={2} maxLength={120} required /></div>}
          <div className="space-y-1.5"><Label htmlFor="pay-mode">Forma de remuneração</Label>
            <select id="pay-mode" className={selectClass} value={mode} onChange={(event) => setMode(event.target.value as ProfessionalPayMode)}>
              <option value="daily">Diária</option><option value="procedure">Por procedimento</option><option value="delivery">Por entrega</option>
              <option value="fixed_day">Valor fixo por serviço do dia</option>
            </select>
          </div>
          <div className="space-y-1.5"><Label htmlFor="pay-effective">Válida a partir de</Label>
            <Input name="effective" id="pay-effective" type="date" min="2000-01-01" max="2099-12-31" defaultValue={payToday()} required />
            {previous && <p className="text-xs text-muted-foreground">Última regra cadastrada com vigência em {dateLabel(previous.effective_from)}.</p>}
          </div>
          {mode === "daily" && <div className="space-y-3">
            <MoneyField id="pay-daily" name="daily" label="Valor da diária (R$)" initial={previous?.daily_cents} required />
            <MoneyField id="pay-planning" name="planning" label="Planejamento (R$, opcional)" initial={previous?.planning_cents} />
            <MoneyField id="pay-saturday" name="saturday" label="Sábado (R$, opcional)" initial={previous?.saturday_cents} />
          </div>}
          {(mode === "delivery" || mode === "fixed_day") && <FixedPriceFields key={mode} mode={mode}
            items={previous?.mode === mode ? previous.price_items : []} />}
          {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
          <div className="flex justify-end"><Button disabled={busy} type="submit">{busy ? "Salvando…" : "Salvar regra"}</Button></div>
        </form>}
      </DialogContent>
    </Dialog>
  );
}

function MoneyField({ id, name, label, initial, required }: {
  id: string; name: string; label: string; initial?: number | null; required?: boolean;
}) {
  return <div className="space-y-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} name={name} inputMode="decimal" placeholder="0,00" defaultValue={editableAmount(initial)} required={required} maxLength={14} />
  </div>;
}

function AttendanceDialog({ unit, profile, date, row, onClose, onSaved }: {
  unit: ProfessionalPayUnit; profile: Profile; date: string; row?: ProfessionalAttendance;
  onClose: () => void; onSaved: () => void;
}) {
  const editable = !row || row.status === "pending";
  const [rule, setRule] = useState<Rule | null>(null);
  const [history, setHistory] = useState<History[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [planning, setPlanning] = useState(row?.service_kind === "planning");
  const [paperSigned, setPaperSigned] = useState(row?.professional_signed ?? false);
  const [financeSigned, setFinanceSigned] = useState(row?.finance_signed ?? false);
  const [notes, setNotes] = useState(row?.notes ?? "");
  const [amount, setAmount] = useState(editableAmount(row?.proposed_amount_cents));
  const [appliedItems, setAppliedItems] = useState<ProfessionalAttendancePriceItem[]>(row?.priced_items ?? []);
  const [appliedMode, setAppliedMode] = useState(row?.service_kind);
  const [loading, setLoading] = useState(editable);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<"pay" | "reopen" | "cancel" | null>(null);
  const attendanceId = row?.id;
  const professionalId = profile.id;
  const professionalSigned = Boolean(row?.tablet_signed_at) || paperSigned;

  useEffect(() => {
    let active = true;
    if (editable) {
      void readRule(unit.id, professionalId, date).then(
        (value) => { if (active) setRule(value); },
        () => { if (active) setLoadError("Não foi possível consultar a regra de remuneração."); },
      ).finally(() => { if (active) setLoading(false); });
    }
    if (attendanceId) {
      void getSupabaseBrowserClient().from("professional_attendance_history").select("*")
        .eq("unit_id", unit.id).eq("attendance_id", attendanceId).order("id", { ascending: false })
        .then(({ data, error }) => {
          if (active) {
            setHistoryError(Boolean(error));
            setHistory(data ?? []);
          }
        });
    }
    return () => { active = false; };
  }, [unit.id, professionalId, date, editable, attendanceId]);

  const hasPlanning = rule?.mode === "daily" && rule.planning_cents !== null;
  const selectedPlanning = hasPlanning && planning;
  const hasSaturday = rule?.mode === "daily" && rule.saturday_cents !== null && isAttendanceSaturday(date);
  const service = rule?.mode === "daily" ? (selectedPlanning ? "planning" : hasSaturday ? "saturday" : "daily") : rule?.mode;
  const fixedAmount = selectedPlanning ? rule?.planning_cents : hasSaturday ? rule?.saturday_cents : rule?.daily_cents;
  const pricedMode = rule?.mode === "daily" ? undefined : rule?.mode;
  const isFixedDay = pricedMode === "fixed_day";
  const catalog = rule?.price_items ?? [];
  const outdatedItems = Boolean(pricedMode && appliedItems.length && (appliedMode !== pricedMode
    || (pricedMode !== "procedure" && appliedItems.some((item) => !catalog.some((price) => price.name === item.name && price.unit_cents === item.unit_cents)))));
  const currentItems = pricedMode && !outdatedItems ? appliedItems : [];
  const calculatedAmount = currentItems.length ? pricedAttendanceTotal(currentItems) : null;
  const allowManual = (pricedMode === "delivery" && !catalog.length)
    || (pricedMode === "procedure" && row?.service_kind === "procedure" && Boolean(row.proposed_amount_cents) && !row.priced_items?.length);
  const amountCents = calculatedAmount ?? (allowManual ? payCents(amount) : null);
  const invalidManualAmount = Boolean(allowManual && calculatedAmount === null && amount.trim() && !amountCents);
  const canValidate = !busy && professionalSigned && financeSigned && !outdatedItems
    && (!pricedMode || Boolean(amountCents && (isFixedDay || notes.trim())));

  async function save(nextAction: AttendanceAction, extra: Record<string, Json> = {}) {
    if (busy) return;
    setBusy(true);
    setSaveError("");
    try {
      const { error } = await getSupabaseBrowserClient().rpc("save_professional_attendance", {
        p_unit_id: unit.id,
        p_action: nextAction,
        p_input: {
          professional_id: profile.id,
          work_date: date,
          revision: row?.revision ?? 0,
          rule_id: rule?.id ?? null,
          planning: selectedPlanning,
          professional_signed: professionalSigned,
          finance_signed: financeSigned,
          notes,
          amount_cents: amountCents,
          priced_items: currentItems,
          ...extra,
        },
      });
      if (error) throw error;
      const messages = { pending: "Pendência salva", validate: "Comparecimento enviado para aprovação", pay: "Pagamento registrado", reopen: "Dia reaberto", cancel: "Lançamento cancelado" };
      toast.success(messages[nextAction]);
      onSaved();
    } catch (error) {
      setSaveError(failMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action) return;
    const fields = new FormData(event.currentTarget);
    void save(action, {
      paid_on: fields.get("paid_on")?.toString() ?? null,
      payment_reference: fields.get("payment_reference")?.toString() ?? null,
      reason: fields.get("reason")?.toString() ?? null,
    });
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{profile.name}</DialogTitle>
          <DialogDescription>{dateLabel(date)} · {unit.name}</DialogDescription>
        </DialogHeader>
        {row && <div className="flex flex-wrap items-center gap-3 text-sm">
          <Status row={row} />
          {!editable && <span>{serviceLabels[row.service_kind]}</span>}
          {row.amount_cents && <strong className="tabular-nums">{formatPayAmount(row.amount_cents)}</strong>}
        </div>}
        {row?.tablet_signed_at && <AttendanceSignatureEvidence unitId={unit.id} row={row} />}
        {row?.paid_on && <p className="text-sm">Pagamento em {dateLabel(row.paid_on)}{row.payment_reference && " · " + row.payment_reference}</p>}
        {!editable && row?.notes && <p className="text-sm">{row.notes}</p>}
        {!editable && Boolean(row?.priced_items?.length) && <ul className="space-y-1 text-sm text-muted-foreground">
          {row?.priced_items.map((item) => <li key={item.name}>
            {row.service_kind === "fixed_day" ? item.name : `${item.quantity} × ${item.name} · ${formatPayAmount(item.unit_cents)} cada`}
          </li>)}
        </ul>}
        {loading && <p role="status" className="text-sm">Consultando regra da data…</p>}
        {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
        {editable && !loading && !loadError && !rule && <p className="text-sm">Cadastre uma regra com vigência nesta data para lançar o comparecimento.</p>}
        {editable && rule && !action && <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (canValidate) void save("validate");
        }}>
          <p className="text-sm">{service && serviceLabels[service]}{fixedAmount && " · " + formatPayAmount(fixedAmount)}</p>
          {hasPlanning && <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={planning} onChange={(event) => setPlanning(event.target.checked)} /> Dia de planejamento
          </label>}
          <fieldset className="space-y-2 rounded-xl border p-3">
            <legend className="px-1 text-sm font-medium">Assinaturas e conferência</legend>
            {row?.tablet_signed_at ? (
              <p className="text-sm">Assinatura do profissional registrada no tablet</p>
            ) : (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={paperSigned} onChange={(event) => setPaperSigned(event.target.checked)} /> Assinatura do profissional conferida na folha física
              </label>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={financeSigned} onChange={(event) => setFinanceSigned(event.target.checked)} /> Visto do financeiro conferido
            </label>
          </fieldset>
          {isFixedDay && <div className="space-y-1.5">
            <Label htmlFor="attendance-fixed-day-service">Serviço do dia</Label>
            <select id="attendance-fixed-day-service" className={selectClass} value={currentItems[0]?.name ?? ""} disabled={busy}
              onChange={(event) => {
                const item = catalog.find((price) => price.name === event.target.value);
                setAppliedItems(item ? [{ ...item, quantity: 1 }] : []);
                setAppliedMode("fixed_day");
              }}>
              <option value="">A confirmar</option>
              {catalog.map((item) => <option key={item.name} value={item.name}>{item.name} · {formatPayAmount(item.unit_cents)}</option>)}
            </select>
          </div>}
          {pricedMode && <div className="space-y-1.5">
            <Label htmlFor="attendance-amount">Valor total conferido no dia (R$)</Label>
            <Input id="attendance-amount" inputMode="decimal" placeholder="0,00" value={calculatedAmount !== null ? editableAmount(calculatedAmount) : allowManual ? amount : ""}
              maxLength={14} readOnly={!allowManual || calculatedAmount !== null} onChange={(event) => setAmount(event.target.value)} />
            {pricedMode !== "fixed_day" && <AttendancePriceCalculator mode={pricedMode} unitId={unit.id} professionalId={profile.id} catalog={catalog}
              appliedItems={currentItems} disabled={busy} onApply={(items) => { setAppliedItems(items); setAppliedMode(pricedMode); }} />}
            {!isFixedDay && currentItems.length > 0 && <p className="text-xs text-muted-foreground">{currentItems.map((item) => `${item.quantity} × ${item.name}`).join(" · ")}</p>}
            {outdatedItems && <p role="alert" className="text-xs text-destructive">A regra mudou. Confira o valor pela regra atual.</p>}
            {outdatedItems && (isFixedDay || (!catalog.length && pricedMode === "delivery")) && <Button type="button" size="sm" variant="outline"
              onClick={() => { setAppliedItems([]); setAmount(""); }}>Limpar cálculo anterior</Button>}
            {invalidManualAmount && <p className="text-xs text-destructive">Informe um valor positivo. Use vírgula para os centavos.</p>}
          </div>}
          <div className="space-y-1.5"><Label htmlFor="attendance-notes">{pricedMode && !isFixedDay ? "Procedimentos ou entregas conferidos" : "Observação (opcional)"}</Label>
            <Textarea id="attendance-notes" value={notes} maxLength={600} onChange={(event) => setNotes(event.target.value)} />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy || outdatedItems || invalidManualAmount} onClick={() => void save("pending")}>Salvar pendência</Button>
            <Button type="submit" disabled={!canValidate}>
              {busy ? "Salvando…" : row?.tablet_signed_at ? "Enviar para aprovação" : "Validar comparecimento"}
            </Button>
          </div>
        </form>}
        {row && !action && row.status !== "paid" && <div className="flex flex-wrap justify-end gap-2">
          {(row.status === "validated" || row.status === "cancelled") && <Button variant="outline" disabled={busy} onClick={() => { setSaveError(""); setAction("reopen"); }}>Reabrir dia</Button>}
          {row.status !== "cancelled" && <Button variant="ghost" disabled={busy} onClick={() => { setSaveError(""); setAction("cancel"); }}>Cancelar lançamento</Button>}
          {row.status === "validated" && row.approved_at && <Button disabled={busy} onClick={() => { setSaveError(""); setAction("pay"); }}>Registrar pagamento</Button>}
        </div>}
        {action && <form onSubmit={confirm} className="space-y-4 rounded-xl border p-3">
          {action === "pay" ? <>
            <div className="space-y-1.5"><Label htmlFor="attendance-paid-on">Data do pagamento efetuado</Label>
              <Input id="attendance-paid-on" name="paid_on" type="date" min={date} max={payToday()} defaultValue={payToday()} required />
            </div>
            <div className="space-y-1.5"><Label htmlFor="attendance-reference">Referência do comprovante (opcional)</Label>
              <Input id="attendance-reference" name="payment_reference" maxLength={180} />
            </div>
          </> : <div className="space-y-1.5"><Label htmlFor="attendance-reason">{action === "cancel" ? "Motivo do cancelamento" : "Motivo da reabertura"}</Label>
            <Textarea id="attendance-reason" name="reason" required maxLength={600} />
          </div>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { setAction(null); setSaveError(""); }}>Voltar</Button>
            <Button type="submit" disabled={busy}>{busy ? "Salvando…" : action === "pay" ? "Confirmar pagamento" : action === "cancel" ? "Confirmar cancelamento" : "Confirmar reabertura"}</Button>
          </div>
        </form>}
        {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
        {historyError && <p role="alert" className="text-sm text-destructive">Não foi possível carregar o histórico.</p>}
        {history.length > 0 && <details className="border-t pt-3 text-sm">
          <summary className="cursor-pointer font-medium">Histórico deste dia</summary>
          <ol className="mt-2 space-y-2">
            {history.map((entry) => <li key={entry.id} className="text-muted-foreground">
              {historyDate.format(new Date(entry.occurred_at))} · {entry.actor_name} · {entry.snapshot.signature_event === "tablet_signed"
                ? "Presença confirmada no tablet" : entry.snapshot.approval_event === "approved"
                  ? "Diária aprovada" : entry.snapshot.status === "validated" ? "Comparecimento validado" : attendanceLabels[entry.snapshot.status]}
              {entry.snapshot.amount_cents && " · " + formatPayAmount(entry.snapshot.amount_cents)}
              {entry.snapshot.change_reason && <p>{entry.snapshot.change_reason}</p>}
            </li>)}
          </ol>
        </details>}
      </DialogContent>
    </Dialog>
  );
}

function AttendanceSignatureEvidence({ unitId, row }: { unitId: number; row: ProfessionalAttendance }) {
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadSignature() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await getSupabaseBrowserClient().rpc("get_professional_attendance_signature", {
        p_unit_id: unitId,
        p_attendance_id: row.id,
      });
      if (result.error || !result.data || !result.data.startsWith("data:image/png;base64,")) {
        setError("Não foi possível carregar a assinatura.");
      } else {
        setImage(result.data);
      }
    } catch {
      setError("Não foi possível carregar a assinatura.");
    } finally {
      setBusy(false);
    }
  }

  if (!row.tablet_signed_at) return null;
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p>Assinada no tablet em {historyDate.format(new Date(row.tablet_signed_at))}</p>
        <Button type="button" size="sm" variant="outline" disabled={busy}
          onClick={() => { if (image) setImage(null); else void loadSignature(); }}>
          {image ? "Ocultar assinatura" : busy ? "Carregando…" : "Ver assinatura"}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {image && (
        // The private drawing is a PNG returned by the authorized RPC, served as an inline data URL.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="Assinatura manuscrita do profissional" width={640} height={256} className="h-auto w-full rounded-lg border bg-white" />
      )}
    </div>
  );
}
