"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, LoaderCircle, Search } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { analyticsUnitCode } from "@/lib/collection-analytics";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type Props = { unit: string; onOpen: (id: string) => void };
const patients = z.array(z.object({
  id: z.string().min(1), patient: z.string().min(1), unit: z.string().min(1), count: z.number().int().positive(),
})).max(30);

export function FindHistoricalAgreement({ unit, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button variant="outline" type="button" className="rounded-xl"><Search />Localizar no Clinicorp</Button>
    </DialogTrigger>
    {open && <PatientSearch key={unit} unit={unit} onOpen={id => { setOpen(false); onOpen(id); }} />}
  </Dialog>;
}

function PatientSearch({ unit, onOpen }: Props) {
  const [name, setName] = useState("");
  const [rows, setRows] = useState<z.infer<typeof patients>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const search = name.trim().replace(/\s+/g, " ");
  const valid = (search.match(/\p{L}/gu)?.length ?? 0) >= 3;
  useEffect(() => () => request.current?.abort(), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !valid) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setRows(undefined);
    setError("");
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc("get_renegotiation_patients", {
        p_search: search, p_unit_code: analyticsUnitCode(unit) ?? undefined,
      }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error) throw error;
      setRows(patients.parse(data));
    } catch {
      if (!controller.signal.aborted) setError("Não foi possível consultar os pacientes. Confira a unidade e tente novamente.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto rounded-3xl p-5 sm:max-w-xl">
    <DialogHeader className="pr-5 text-left">
      <DialogTitle className="font-display text-xl">Localizar no Clinicorp</DialogTitle>
      <DialogDescription className="leading-5 text-[#53675b]">
        A busca mostra pacientes com boletos na unidade selecionada. Abra a ficha para conferir se houve acordo.
        A consulta não registra uma renegociação.
      </DialogDescription>
    </DialogHeader>
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <label className="grid min-w-0 flex-1 basis-48 gap-1.5 text-sm font-medium">
        Nome do paciente
        <Input type="search" required autoComplete="off" placeholder="Pelo menos 3 letras" maxLength={100}
          className="h-10 rounded-xl" value={name} onChange={e => {
            request.current?.abort();
            setName(e.target.value);
            setRows(undefined);
            setError("");
            setBusy(false);
          }} />
      </label>
      <Button type="submit" className="h-10 rounded-xl" disabled={busy || !valid}>
        {busy ? <LoaderCircle className="animate-spin" /> : <Search />}{busy ? "Buscando…" : "Buscar"}
      </Button>
    </form>
    {error && <p role="alert" className="text-sm text-[#923a30]">{error}</p>}
    {rows && <p role="status" className="text-sm text-[#52685a]">{rows.length === 30
      ? "Exibindo até 30 pacientes. Digite mais do nome para refinar a busca."
      : rows.length ? rows.length === 1 ? "1 paciente com boletos" : rows.length + " pacientes com boletos"
      : "Nenhum paciente com boletos encontrado. Confira o nome e a unidade."}</p>}
    {!!rows?.length && <ul className="max-h-[46dvh] divide-y overflow-y-auto rounded-2xl border bg-white">
      {rows.map(row => <li key={row.id}>
        <button type="button" className="flex w-full items-center justify-between gap-3 p-3 text-left text-sm hover:bg-[#f5faf6] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#00bf63]"
          onClick={() => onOpen(row.id)}>
          <span className="grid min-w-0 gap-1">
            <strong className="break-words">{row.patient}</strong>
            <span className="text-xs text-[#52685a]">{row.unit} · {row.count === 1 ? "1 boleto" : row.count + " boletos"}</span>
          </span>
          <span className="flex items-center gap-1 font-medium text-[#146640]">Abrir <ChevronRight className="size-4" /></span>
        </button>
      </li>)}
    </ul>}
  </DialogContent>;
}
