"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, History, LoaderCircle, Search } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getLyvraUserId, getSupabaseBrowserClient, inSupportBeta } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/database.types";

type PaidBoleto = Database["public"]["Functions"]["get_fiscal_paid_boleto_queue"]["Returns"][number];
type Delivery = Database["public"]["Functions"]["get_invoice_delivery_history"]["Returns"][number];
type PageResult = { key: string; rows: PaidBoleto[] } | { key: string; error: string };
type DeliveryModal = { mode: "register" | "history"; row: PaidBoleto };

const pageSize = 50;
const brazilTimeZone = "America/Sao_Paulo";
const monthFormat = new Intl.DateTimeFormat("pt-BR", { year: "numeric", month: "2-digit", timeZone: brazilTimeZone });
const dateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: brazilTimeZone });
const historyDateFormat = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: brazilTimeZone });
const currencyFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const proofBucket = "invoice-delivery-proofs";
const clinicorpUrl = "https://sistema.clinicorp.com/";
const proofFileLimit = 5 * 1024 * 1024;
const allowedProofTypes: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const statusOptions = [
  { value: "all", label: "Todas as situações" },
  { value: "unissued", label: "Em aberto" },
  { value: "pending", label: "Com pendência" },
  { value: "issued", label: "Emitidas" },
  { value: "renegotiated", label: "Com renegociação" },
  { value: "sent", label: "Enviadas" },
];

function currentMonth() {
  const parts = monthFormat.formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return year && month ? `${year}-${month}` : "";
}

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormat.format(date);
}

function queryErrorMessage(error: unknown) {
  switch (errorCode(error)) {
    case "42501": return "Seu acesso não permite consultar as notas fiscais desta unidade.";
    case "22007":
    case "22008":
    case "22023": return "Selecione um mês válido ou use Todos os meses.";
    case "57014": return "A consulta demorou mais que o esperado. Tente novamente.";
    case "PGRST202": return "A consulta fiscal está temporariamente indisponível.";
    case "PGRST301":
    case "PGRST303": return "Sua sessão venceu. Entre novamente para consultar as notas.";
    default: return "Não foi possível consultar as notas fiscais.";
  }
}

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "";
}

function FiscalStatus({ status }: { status: PaidBoleto["invoice_status"] }) {
  if (status === "issued") return <Badge className="bg-[#e4f6ea] text-[#207540]">Emitida</Badge>;
  if (status === "unissued") return <Badge className="bg-[#eef2ed] text-[#506357]">Em aberto</Badge>;
  return <Badge className="bg-[#fff0ce] text-[#8b6114]">Com pendência</Badge>;
}

function RegisterDeliveryDialog({ row, onClose, onRegistered }: { row: PaidBoleto; onClose: () => void; onRegistered: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [proofLocked, setProofLocked] = useState(false);
  const proof = useRef<{ path: string; uploaded: boolean } | null>(null);

  function chooseProof(candidate: File | null) {
    setError("");
    setFile(null);
    if (!candidate) return;
    if (!allowedProofTypes[candidate.type] || candidate.size === 0 || candidate.size > proofFileLimit) {
      setError("Anexe um print em PNG, JPG ou WebP de até 5 MB.");
      return;
    }
    setFile(candidate);
  }

  function cancelRegistration() {
    if (saving) return;
    const path = proof.current?.path;
    if (path) {
      // Storage only permits this cleanup while the object has no delivery record.
      void getSupabaseBrowserClient().storage.from(proofBucket).remove([path]).catch(() => {});
    }
    onClose();
  }

  async function registerDelivery(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || saving || !row.invoice_id) return;
    setError("");
    setSaving(true);
    try {
      const supabase = getSupabaseBrowserClient();
      if (!proof.current) {
        const userId = await getLyvraUserId();
        if (!userId) {
          setError("Entre novamente para registrar o envio.");
          return;
        }
        proof.current = {
          path: `${userId}/${row.installment_id}/${crypto.randomUUID()}.${allowedProofTypes[file.type]}`,
          uploaded: false,
        };
        setProofLocked(true);
      }

      // Keep the path if either request has an ambiguous outcome. Retrying uses the same proof.
      const attachment = proof.current;
      if (!attachment.uploaded) {
        const { error: uploadError } = await supabase.storage.from(proofBucket).upload(attachment.path, file, {
          contentType: file.type,
          upsert: false,
        });
        if (uploadError && uploadError.status !== 409 && uploadError.statusCode !== "409" && errorCode(uploadError) !== "ResourceAlreadyExists") {
          setError("Não foi possível carregar o print. Tente novamente.");
          return;
        }
        attachment.uploaded = true;
      }

      const { error: saveError } = await supabase.rpc("register_invoice_delivery", {
        p_installment_id: row.installment_id,
        p_invoice_id: row.invoice_id,
        p_proof_path: attachment.path,
      });
      if (saveError) {
        switch (errorCode(saveError)) {
          case "23505": setError("O envio desta nota já foi registrado. Feche e consulte o histórico."); break;
          case "55000": setError("A autorização desta nota mudou. Confira a situação atual no Clinicorp."); break;
          case "42501": setError("Seu acesso não permite registrar o envio desta nota."); break;
          case "22023":
            attachment.uploaded = false;
            setError("Não foi possível validar o print. Tente novamente.");
            break;
          default: setError("O envio ainda não foi confirmado. Tente novamente com o mesmo print.");
        }
        return;
      }
      toast.success("Envio da nota registrado.");
      onRegistered();
    } catch {
      setError("O envio ainda não foi confirmado. Tente novamente com o mesmo print.");
    } finally {
      setSaving(false);
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open) cancelRegistration(); }}>
    <DialogContent showCloseButton={!saving}>
      <DialogHeader>
        <DialogTitle>Registrar envio da nota</DialogTitle>
        <DialogDescription>{row.patient_name}. Anexe o print que mostra o PDF da nota enviado ao paciente.</DialogDescription>
      </DialogHeader>
      <form onSubmit={registerDelivery} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="invoice-proof">Print do envio</Label>
          <Input id="invoice-proof" type="file" required accept="image/png,image/jpeg,image/webp" disabled={saving || proofLocked} onChange={(event) => chooseProof(event.target.files?.[0] ?? null)} />
          <p className="text-xs text-muted-foreground">PNG, JPG ou WebP de até 5 MB.</p>
        </div>
        {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={cancelRegistration}>Cancelar</Button>
          <Button type="submit" disabled={!file || saving || !row.invoice_id}>
            {saving && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
            {saving ? "Registrando…" : "Confirmar envio"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function DeliveryHistoryDialog({ row, onClose }: { row: PaidBoleto; onClose: () => void }) {
  const [result, setResult] = useState<{ rows: Delivery[] } | { error: true } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [proof, setProof] = useState<{ path: string; url?: string; error?: true } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadHistory() {
      try {
        const { data, error } = await getSupabaseBrowserClient().rpc("get_invoice_delivery_history", {
          p_installment_id: row.installment_id,
        }).abortSignal(controller.signal);
        if (error) throw error;
        if (!controller.signal.aborted) setResult({ rows: data ?? [] });
      } catch {
        if (!controller.signal.aborted) setResult({ error: true });
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [attempt, row.installment_id]);

  async function openProof(path: string) {
    if (inSupportBeta()) {
      toast.info("O beta descarta o print após a simulação.");
      return;
    }
    setProof({ path });
    try {
      const { data, error } = await getSupabaseBrowserClient().storage.from(proofBucket).createSignedUrl(path, 60);
      if (error || !data?.signedUrl) throw error;
      setProof((current) => current?.path === path ? { path, url: data.signedUrl } : current);
    } catch {
      setProof((current) => current?.path === path ? { path, error: true } : current);
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Histórico de envio</DialogTitle>
        <DialogDescription>{row.patient_name} · {row.unit_name}</DialogDescription>
      </DialogHeader>
      {!result ? <p role="status" className="text-sm text-muted-foreground">Carregando histórico…</p>
        : "error" in result ? <div className="space-y-2" role="alert">
          <p className="text-sm text-destructive">Não foi possível consultar o histórico de envio.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>Tentar novamente</Button>
        </div>
        : !result.rows.length ? <p className="text-sm text-muted-foreground">Nenhum envio registrado para esta parcela.</p>
        : <ul className="space-y-3">{result.rows.map((delivery) => {
          const preview = proof?.path === delivery.proof_path ? proof : null;
          const loading = preview && !preview.url && !preview.error;
          return <li key={delivery.proof_path} className="space-y-2 rounded-xl border p-3 text-sm">
            <p className="font-medium">{delivery.sent_by_name} · {historyDateFormat.format(new Date(delivery.sent_at))}</p>
            {delivery.invoice_id !== row.invoice_id && <p className="text-xs text-muted-foreground">Envio de uma emissão anterior</p>}
            <Button type="button" size="sm" variant="outline" disabled={Boolean(loading)} onClick={() => void openProof(delivery.proof_path)}>
              {loading ? "Abrindo print…" : "Ver print"}
            </Button>
            {preview?.error && <p role="alert" className="text-xs text-destructive">Não foi possível abrir o print.</p>}
            {preview?.url && <img src={preview.url} referrerPolicy="no-referrer" className="max-h-80 max-w-full rounded border object-contain" alt="Print do envio da nota ao paciente" />}
          </li>;
        })}</ul>}
    </DialogContent>
  </Dialog>;
}

export function PaidBoletoInvoices({ unit, canRegister }: { unit: string; canRegister: boolean }) {
  const [initialMonth] = useState(currentMonth);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [pagination, setPagination] = useState({ unit, page: 0 });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<PageResult | null>(null);
  const [modal, setModal] = useState<DeliveryModal | null>(null);

  const unitCode = unit === "todas" ? null : unit === "salto" ? "salto_de_pirapora" : unit;
  const page = pagination.unit === unit ? pagination.page : 0;
  const search = query.trim();
  const month = selectedMonth ?? (search ? "" : initialMonth);
  const key = JSON.stringify([unitCode, month, search, status, page, attempt]);
  const current = result?.key === key ? result : null;
  const pageRows = current && "rows" in current ? current.rows : [];
  const rows = pageRows.slice(0, pageSize);
  const total = pageRows[0]?.total_count ?? null;
  const hasNextPage = total === null ? pageRows.length > pageSize : (page + 1) * pageSize < Number(total);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { data, error } = await getSupabaseBrowserClient().rpc("get_fiscal_paid_boleto_queue", {
          p_unit_code: unitCode,
          p_month: month ? `${month}-01` : null,
          p_patient_query: search,
          p_status: status,
          p_offset: page * pageSize,
        }).abortSignal(controller.signal);

        if (controller.signal.aborted) return;
        if (error) throw error;
        if (!data?.length && page > 0) {
          setPagination({ unit, page: 0 });
          return;
        }
        setResult({ key, rows: data ?? [] });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ key, error: queryErrorMessage(error) });
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, unit, unitCode, month, search, status, page]);

  useEffect(() => {
    if (modal) return;
    const refresh = () => setAttempt((value) => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [modal]);

  function changeMonth(value: string) {
    if (value && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
    setSelectedMonth(value);
    setPagination({ unit, page: 0 });
  }

  function closeRegistration() {
    setModal(null);
    setAttempt((value) => value + 1);
  }

  return <section aria-label="Conferência de notas fiscais" className="space-y-4">
    <div className="surface-card space-y-5 rounded-[24px] p-5 md:p-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#192820]">Emissão e envio</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#65736b]">Consulte as notas dos boletos pagos. A emissão é confirmada pelo Clinicorp. Depois de enviar a nota ao paciente, registre o envio com o print.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(14rem,1fr)_auto_auto]">
        <div className="space-y-2">
          <Label htmlFor="invoice-boleto-search" className="text-[#506357]">Paciente</Label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#718078]" />
            <Input id="invoice-boleto-search" type="search" placeholder="Buscar paciente" value={query} onChange={(event) => {
              setQuery(event.target.value);
              setPagination({ unit, page: 0 });
            }} className="h-10 rounded-xl bg-white pl-9" />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="invoice-boleto-month" className="text-[#506357]">Mês da baixa do pagamento</Label>
          <div className="flex flex-wrap gap-2">
            <Input id="invoice-boleto-month" type="month" value={month} onChange={(event) => changeMonth(event.target.value)} className="h-10 w-48 rounded-xl bg-white" />
            <Button type="button" variant={month ? "outline" : "secondary"} aria-pressed={!month} onClick={() => changeMonth("")} className="h-10 rounded-xl">Todos os meses</Button>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="invoice-boleto-status" className="text-[#506357]">Situação</Label>
          <Select value={status} onValueChange={(value) => {
            setStatus(value);
            setPagination({ unit, page: 0 });
          }}>
            <SelectTrigger id="invoice-boleto-status" className="h-10 w-full rounded-xl bg-white xl:min-w-48"><SelectValue /></SelectTrigger>
            <SelectContent>{statusOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
    </div>

    {!current ? <div role="status" className="surface-card flex min-h-40 items-center justify-center gap-2 rounded-[24px] p-5 text-sm text-[#65736b]">
      <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> Consultando notas fiscais…
    </div> : "error" in current ? <div role="alert" className="surface-card space-y-3 rounded-[24px] p-5">
      <p className="flex items-center gap-2 font-semibold text-[#934e3f]"><AlertCircle aria-hidden="true" className="size-5" /> {current.error}</p>
      <Button type="button" variant="outline" onClick={() => setAttempt((value) => value + 1)} className="rounded-xl">Tentar novamente</Button>
    </div> : !rows.length ? <div role="status" className="surface-card grid min-h-40 place-items-center rounded-[24px] p-5 text-center text-sm text-[#65736b]">
      <div>
        <p>Nenhum boleto pago encontrado com esses filtros.</p>
        {month && search && <Button type="button" variant="link" onClick={() => changeMonth("")}>Buscar em todos os meses</Button>}
      </div>
    </div> : <div className="surface-card overflow-hidden rounded-[24px]">
      <Table aria-label="Boletos pagos e situação das notas fiscais">
        <TableHeader>
          <TableRow className="bg-[#fafbf8]">
            <TableHead className="pl-5">Paciente</TableHead>
            <TableHead>Boleto</TableHead>
            <TableHead>Baixa do pagamento</TableHead>
            <TableHead>Valor pago</TableHead>
            <TableHead>Emissão da NF</TableHead>
            <TableHead>Situação</TableHead>
            <TableHead className="pr-5">Envio ao paciente</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{rows.map((row) => (
          <TableRow key={row.installment_id}>
            <TableCell className="py-3 pl-5">
              <p className="font-medium text-[#192820]">{row.patient_name}</p>
              <p className="mt-1 text-xs text-[#65736b]">{row.unit_name}</p>
            </TableCell>
            <TableCell>
              <p>{row.installment_number == null ? "—" : `Parcela ${row.installment_number}`}</p>
              <p className="mt-1 text-xs text-[#65736b]">Vencimento {formatDate(row.due_date)}</p>
            </TableCell>
            <TableCell className="tabular-nums">{formatDate(row.paid_at)}</TableCell>
            <TableCell className="font-medium tabular-nums">{currencyFormat.format(row.paid_amount)}</TableCell>
            <TableCell className="tabular-nums">
              {row.invoice_status === "issued" ? formatDate(row.invoice_issued_at)
                : row.days_waiting === null ? "—"
                : row.days_waiting === 0 ? "Aguardando desde hoje"
                : `${row.days_waiting} ${row.days_waiting === 1 ? "dia" : "dias"} em atraso`}
            </TableCell>
            <TableCell>
              <FiscalStatus status={row.invoice_status} />
              {!inSupportBeta() && row.invoice_status !== "issued" && <a href={clinicorpUrl} target="_blank" rel="noopener noreferrer" className="mt-1 block text-xs text-[#355e46] underline underline-offset-2">
                {row.invoice_status === "unissued" ? "Emitir no Clinicorp" : "Conferir no Clinicorp"}
              </a>}
              {row.renegotiation_status && <p className="mt-1 text-xs text-[#506357]">{row.renegotiation_status === "renegotiated" ? "Renegociado" : "Negociação registrada"}</p>}
            </TableCell>
            <TableCell className="pr-5">
              <div className="space-y-1">
                {row.sent_at && <div className="space-y-1">
                  <Badge className="bg-[#e4f6ea] text-[#207540]">Enviado</Badge>
                  <p className="text-xs text-[#65736b]">{formatDate(row.sent_at)}</p>
                </div>}
                <div className="flex items-center gap-1">
                  {canRegister && row.invoice_status === "issued" && row.invoice_id && !row.sent_at && <Button type="button" variant="outline" size="sm" className="rounded-xl" onClick={() => setModal({ mode: "register", row })}>Marcar como enviado</Button>}
                  <Button type="button" variant="ghost" size="sm" aria-label={"Histórico de envio de " + row.patient_name} onClick={() => setModal({ mode: "history", row })}><History aria-hidden="true" /> Histórico</Button>
                </div>
              </div>
            </TableCell>
          </TableRow>
        ))}</TableBody>
      </Table>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e7ebe7] px-5 py-3">
        <p aria-live="polite" className="text-sm text-[#65736b]">Boletos {page * pageSize + 1}–{page * pageSize + rows.length}{total !== null ? ` de ${total}` : ""}</p>
        <nav aria-label="Páginas dos boletos pagos" className="flex gap-2">
          <Button type="button" variant="outline" size="sm" disabled={page === 0} onClick={() => setPagination({ unit, page: page - 1 })} className="rounded-xl"><ChevronLeft aria-hidden="true" />Anterior</Button>
          <Button type="button" variant="outline" size="sm" disabled={!hasNextPage} onClick={() => setPagination({ unit, page: page + 1 })} className="rounded-xl">Próxima<ChevronRight aria-hidden="true" /></Button>
        </nav>
      </div>
    </div>}
    {modal?.mode === "register" && <RegisterDeliveryDialog row={modal.row} onClose={closeRegistration} onRegistered={closeRegistration} />}
    {modal?.mode === "history" && <DeliveryHistoryDialog row={modal.row} onClose={() => setModal(null)} />}
  </section>;
}
