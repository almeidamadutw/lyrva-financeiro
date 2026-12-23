"use client";

import { useEffect, useState } from "react";
import { Check, Link2, LoaderCircle, Search } from "lucide-react";
import { toast } from "sonner";
import { ManualPatientDialog } from "@/components/manual-patient-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getSupabaseBrowserClient, inSupportBeta } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/database.types";

type Row = Database["public"]["Functions"]["get_patient_directory_page"]["Returns"][number];
type Page = { key: string; rows: Row[] } | { key: string; error: string };
type Props = {
  unit: string;
  units: readonly { code: string; name: string }[];
  canEdit: boolean;
};
const pageSize = 50;
const amount = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const payments: Record<string, string> = {
  boleto: "Boleto", card: "Cartão", pix: "Pix", cash: "Dinheiro", transfer: "Transferência", other: "Outro",
};
const frequencies: Record<string, string> = {
  yearly: "Anual", four_monthly: "Quadrimestral", monthly: "Mensal", custom: "Personalizada",
};

export function PatientsView({ unit, units, canEdit }: Props) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("open");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Page | null>(null);
  const [requestingId, setRequestingId] = useState<number | null>(null);
  const refresh = () => setRevision(value => value + 1);
  const unitCode = unit === "todas" ? null : unit === "salto" ? "salto_de_pirapora" : unit;
  const search = query.trim();
  const key = JSON.stringify([unitCode, status, search, page, revision]);
  const current = result?.key === key ? result : null;
  const rows = current && "rows" in current ? current.rows : [];
  const total = Number(rows[0]?.total_count ?? 0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { data, error } = await getSupabaseBrowserClient().rpc("get_patient_directory_page", {
          p_unit_code: unitCode, p_status: status, p_query: search, p_offset: page * pageSize,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) throw error;
        if (!data?.length && page > 0) {
          setPage(0);
          return;
        }
        setResult({ key, rows: data ?? [] });
      } catch (error) {
        if (controller.signal.aborted) return;
        const code = error && typeof error === "object" && "code" in error ? error.code : null;
        setResult({ key, error: code === "42501" ? "Confira se seu perfil tem acesso a esta unidade."
          : code === "57014" ? "A busca demorou demais. Tente buscar pelo nome ou escolher uma unidade."
          : "Não foi possível carregar os pacientes. Confira a conexão e tente novamente." });
      }
    }, search ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, unitCode, status, search, page]);

  const requestSettlement = async (row: Row) => {
    if (inSupportBeta()) {
      toast.info("A abertura do Clinicorp está desativada no modo beta.");
      return;
    }
    const clinicorpUrl = row.clinicorp_url || "https://sistema.clinicorp.com/";
    if (row.settlement_state === "requested") {
      window.open(clinicorpUrl, "_blank", "noopener,noreferrer");
      return;
    }
    if (!canEdit || row.settled_at || requestingId !== null) return;
    setRequestingId(row.patient_unit_id);
    const clinicorpWindow = window.open("about:blank", "_blank");
    if (clinicorpWindow) clinicorpWindow.opener = null;
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc("request_clinicorp_settlement", {
        p_patient_id: row.patient_id, p_unit_id: row.unit_id, p_payment_plan_id: null,
      });
      if (error || !data?.length) throw error;
      const targetUrl = data[0].clinicorp_url || clinicorpUrl;
      if (clinicorpWindow) clinicorpWindow.location.href = targetUrl;
      else window.open(targetUrl, "_blank", "noopener,noreferrer");
      toast.success("Baixa solicitada", {
        description: "Faça a baixa no Clinicorp. O LYVRA confirmará quando o pagamento aparecer na sincronização.",
      });
      refresh();
    } catch {
      clinicorpWindow?.close();
      toast.error("Não foi possível iniciar a baixa. Confira o cadastro no Clinicorp e tente novamente.");
    } finally {
      setRequestingId(null);
    }
  };

  return <section className="surface-card overflow-hidden rounded-[24px]">
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e7ebe7] p-5 md:p-6">
      <div>
        <h2 className="font-display text-xl font-semibold text-[#192820]">Pacientes</h2>
        <p className="mt-1 text-sm text-[#718078]">Consulte a situação de cada paciente na unidade selecionada.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {canEdit && <ManualPatientDialog onSaved={refresh} units={units} />}
        <div className="relative w-full sm:w-52">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#8b9690]" />
          <Input value={query} onChange={e => { setPage(0); setQuery(e.target.value); }}
            aria-label="Buscar paciente por nome" placeholder="Buscar paciente" className="h-10 rounded-xl pl-9" />
        </div>
        <Select value={status} onValueChange={value => { setPage(0); setStatus(value); }}>
          <SelectTrigger aria-label="Situação da baixa" className="h-10 w-44 rounded-xl"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="open">Ativos</SelectItem>
            <SelectItem value="requested">Baixa solicitada</SelectItem>
            <SelectItem value="settled">Quitados</SelectItem>
            <SelectItem value="all">Todos</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
    {!current ? <div className="grid min-h-52 place-items-center text-sm" role="status">
      <span className="flex items-center gap-2"><LoaderCircle className="size-4 animate-spin" />Carregando pacientes…</span>
    </div> : "error" in current ? <div className="grid min-h-52 place-content-center justify-items-center gap-3 p-5 text-center text-sm" role="alert">
      <p>{current.error}</p><Button variant="outline" onClick={refresh}>Tentar novamente</Button>
    </div> : !rows.length ? <p className="grid min-h-52 place-items-center text-sm text-[#64746b]" role="status">Nenhum paciente neste filtro.</p>
    : <>
      <Table>
        <TableHeader><TableRow className="bg-[#fafbf8]">
          <TableHead className="pl-6">Paciente</TableHead><TableHead>Unidade</TableHead><TableHead>Pagamento</TableHead>
          <TableHead>Periodicidade</TableHead><TableHead>Nota para IR</TableHead><TableHead className="w-44">Baixa</TableHead>
        </TableRow></TableHeader>
        <TableBody>{rows.map(row => {
          const requested = row.settlement_state === "requested" && !row.settled_at;
          return <TableRow key={row.patient_unit_id}>
            <TableCell className="py-4 pl-6">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">{row.full_name}</p>
                {row.settled_at ? <Badge className="bg-[#eaf5df] text-[#54752d]">Quitado</Badge>
                : requested && <Badge className="bg-[#fff3d8] text-[#8a651f]">Baixa solicitada</Badge>}
              </div>
              <p className="mt-1 text-xs text-[#68766f]">{row.cpf || "CPF pendente"} • {row.treatment || "Tratamento não informado"}{requested && " • aguardando confirmação do Clinicorp"}</p>
            </TableCell>
            <TableCell>{row.unit_name}</TableCell>
            <TableCell>
              <p>{row.payment_method ? payments[row.payment_method] ?? row.payment_method : "—"}</p>
              <p className="mt-1 text-xs text-[#68766f]">{row.plan_amount == null ? "Total do contrato a conferir" : amount.format(row.plan_amount)}</p>
            </TableCell>
            <TableCell>{row.invoice_disabled ? <span className="text-[#a05a48]">Não emitir</span> : frequencies[row.invoice_frequency ?? ""] ?? "Regra automática"}</TableCell>
            <TableCell>{row.tax_receipt_ir ? <Badge className="bg-[#eaf5df] text-[#54752d]"><Check /> Sim</Badge> : <Badge variant="secondary">Não</Badge>}</TableCell>
            <TableCell>{row.settled_at ? <span className="text-xs font-medium text-[#54752d]">Confirmado</span>
              : canEdit ? <Button variant={requested ? "outline" : "default"} size="sm" disabled={requestingId !== null}
                onClick={() => void requestSettlement(row)} className={requested ? "rounded-xl" : "rounded-xl bg-[#183b32] hover:bg-[#214d41]"}>
                {requestingId === row.patient_unit_id ? <LoaderCircle className="animate-spin" /> : <Link2 />}
                {requested ? "Abrir Clinicorp" : "Dar baixa no Clinicorp"}
              </Button> : <span className="text-xs text-[#7b897f]">Em aberto</span>}
            </TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
        <span role="status">{page * pageSize + 1}–{page * pageSize + rows.length} de {total.toLocaleString("pt-BR")}</span>
        <div className="flex gap-2">
          <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</Button>
          <Button variant="outline" disabled={(page + 1) * pageSize >= total} onClick={() => setPage(page + 1)}>Próxima</Button>
        </div>
      </footer>
    </>}
  </section>;
}
