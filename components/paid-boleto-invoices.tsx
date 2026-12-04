"use client";

import { useEffect, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, LoaderCircle, Search } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/database.types";

type PaidBoleto = Database["public"]["Functions"]["get_paid_boleto_invoice_queue"]["Returns"][number];
type PageResult = { key: string; rows: PaidBoleto[] } | { key: string; error: true };

const pageSize = 50;
const monthFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "America/Sao_Paulo" });
const dateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" });
const currencyFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const statusOptions = [
  { value: "all", label: "Todas as situações" },
  { value: "unissued", label: "Sem emissão confirmada" },
  { value: "issued", label: "Emitidas" },
  { value: "pending", label: "Com pendência" },
  { value: "renegotiated", label: "Com renegociação" },
];

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormat.format(date);
}

function FiscalStatus({ status }: { status: PaidBoleto["invoice_status"] }) {
  if (status === "issued") return <Badge className="bg-[#e4f6ea] text-[#207540]">Emitida</Badge>;
  if (status === "unissued") return <Badge className="bg-[#eef2ed] text-[#506357]">Sem emissão confirmada</Badge>;
  return <Badge className="bg-[#fff0ce] text-[#8b6114]">Com pendência</Badge>;
}

export function PaidBoletoInvoices({ unit }: { unit: string }) {
  const [month, setMonth] = useState(() => monthFormat.format(new Date()));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [pagination, setPagination] = useState({ unit, page: 0 });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<PageResult | null>(null);

  const unitCode = unit === "todas" ? null : unit === "salto" ? "salto_de_pirapora" : unit;
  const page = pagination.unit === unit ? pagination.page : 0;
  const search = query.trim();
  const key = JSON.stringify([unitCode, month, search, status, page, attempt]);
  const current = result?.key === key ? result : null;
  const rows = current && "rows" in current ? current.rows : [];
  const total = Number(rows[0]?.total_count ?? 0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { data, error } = await getSupabaseBrowserClient().rpc("get_paid_boleto_invoice_queue", {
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
      } catch {
        if (!controller.signal.aborted) setResult({ key, error: true });
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, unit, unitCode, month, search, status, page]);

  function changeMonth(value: string) {
    if (value && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
    setMonth(value);
    setPagination({ unit, page: 0 });
  }

  return <section aria-label="Conferência fiscal dos boletos pagos" className="space-y-4">
    <div className="surface-card space-y-5 rounded-[24px] p-5 md:p-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#192820]">Boletos pagos</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#65736b]">Acompanhe a situação da NF de cada boleto pago. A nota aparece como emitida após a confirmação do Clinicorp para aquele boleto.</p>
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
          <Label htmlFor="invoice-boleto-month" className="text-[#506357]">Mês do pagamento</Label>
          <div className="flex flex-wrap gap-2">
            <Input id="invoice-boleto-month" type="month" value={month} onChange={(event) => changeMonth(event.target.value)} className="h-10 w-40 rounded-xl bg-white" />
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
      <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> Consultando boletos pagos…
    </div> : "error" in current ? <div role="alert" className="surface-card space-y-3 rounded-[24px] p-5">
      <p className="flex items-center gap-2 font-semibold text-[#934e3f]"><AlertCircle aria-hidden="true" className="size-5" /> Não foi possível consultar os boletos.</p>
      <Button type="button" variant="outline" onClick={() => setAttempt((value) => value + 1)} className="rounded-xl">Tentar novamente</Button>
    </div> : !rows.length ? <div role="status" className="surface-card grid min-h-40 place-items-center rounded-[24px] p-5 text-center text-sm text-[#65736b]">
      Nenhum boleto pago encontrado com esses filtros.
    </div> : <div className="surface-card overflow-hidden rounded-[24px]">
      <Table aria-label="Boletos pagos e situação das notas fiscais">
        <TableHeader>
          <TableRow className="bg-[#fafbf8]">
            <TableHead className="pl-5">Paciente</TableHead>
            <TableHead>Boleto</TableHead>
            <TableHead>Pagamento</TableHead>
            <TableHead>Situação da NF</TableHead>
            <TableHead className="pr-5">Renegociação do boleto</TableHead>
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
            <TableCell className="tabular-nums">
              <p className="font-medium">{currencyFormat.format(row.paid_amount)}</p>
              <p className="mt-1 text-xs text-[#65736b]">{row.paid_at ? `Pago em ${formatDate(row.paid_at)}` : "Data do pagamento não informada"}</p>
            </TableCell>
            <TableCell>
              <FiscalStatus status={row.invoice_status} />
              {row.invoice_status === "issued" && row.invoice_issued_at && <p className="mt-1 text-xs text-[#65736b]">{formatDate(row.invoice_issued_at)}</p>}
            </TableCell>
            <TableCell className="pr-5 text-[#506357]">
              {row.renegotiation_status === "renegotiated" ? "Renegociado" : row.renegotiation_status === "negotiation" ? "Negociação registrada" : "—"}
            </TableCell>
          </TableRow>
        ))}</TableBody>
      </Table>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e7ebe7] px-5 py-3">
        <p aria-live="polite" className="text-sm text-[#65736b]">{page * pageSize + 1}–{page * pageSize + rows.length} de {total} boletos</p>
        <nav aria-label="Páginas dos boletos pagos" className="flex gap-2">
          <Button type="button" variant="outline" size="sm" disabled={page === 0} onClick={() => setPagination({ unit, page: page - 1 })} className="rounded-xl"><ChevronLeft aria-hidden="true" />Anterior</Button>
          <Button type="button" variant="outline" size="sm" disabled={(page + 1) * pageSize >= total} onClick={() => setPagination({ unit, page: page + 1 })} className="rounded-xl">Próxima<ChevronRight aria-hidden="true" /></Button>
        </nav>
      </div>
    </div>}
  </section>;
}
