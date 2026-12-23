"use client";

import { useEffect, useState } from "react";
import { CollectionsJourney } from "@/components/collections-journey";
import { Tabs, TabsList, TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { FindHistoricalAgreement } from "@/components/find-historical-agreement";
import { RenegotiationsBoard } from "@/components/renegotiations-board";
import { RenegotiationEditor } from "@/components/renegotiation-editor";
import { analyticsUnitCode } from "@/lib/collection-analytics";
import type { Renegotiation } from "@/lib/renegotiations";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type Result = { rows: Renegotiation[]; today: string };
export function Renegotiations({ unit, initialTab = "queue" }: { unit: string; initialTab?: "queue" | "agreements" }) {
  const [tab, setTab] = useState<string>(initialTab);
  return <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-4">
    <TabsList aria-label="Renegociações" className="h-11 w-full rounded-xl sm:w-fit">
      <TabsTrigger value="queue" className="px-2 text-xs sm:px-4 sm:text-sm">Para renegociar</TabsTrigger>
      <TabsTrigger value="agreements" className="px-2 text-xs sm:px-4 sm:text-sm">Acordos e histórico</TabsTrigger>
    </TabsList>
    <TabsContent value="queue" className="min-w-0">
      <CollectionsJourney unit={unit} portfolio="multiple" onAgreements={() => setTab("agreements")} />
    </TabsContent>
    <TabsContent value="agreements" className="min-w-0"><Agreements unit={unit} /></TabsContent>
  </Tabs>;
}

function Agreements({ unit }: { unit: string }) {
  const [data, setData] = useState<Result>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string>();
  function refresh() {
    setBusy(true);
    setAttempt(n => n + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { data: raw, error } = await getSupabaseBrowserClient().rpc("get_renegotiations", {
          p_unit_code: analyticsUnitCode(unit) ?? undefined,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        const result = raw as unknown as Result;
        if (error || !Array.isArray(result?.rows) || !result.today) throw new Error();
        setData(result);
        setFailed(false);
      } catch { if (!controller.signal.aborted) { setFailed(true); setData(undefined); } }
      finally { if (!controller.signal.aborted) setBusy(false); }
    }
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 120000);
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [unit, attempt]);
  return <div className="min-w-0 space-y-4">
    {failed && <div role="alert" className="surface-card rounded-2xl p-5 text-sm">Não foi possível atualizar os acordos desta unidade. <Button variant="outline" disabled={busy} onClick={refresh}>Tentar de novo</Button></div>}
    {!data && busy && <p className="p-5 text-sm" role="status">Consultando acordos e baixas do Clinicorp…</p>}
    {data && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#dee6df] bg-white p-4 text-sm">
      <div><strong>Acordo feito fora do LYVRA?</strong><p className="text-xs text-[#58685f]">Confira o histórico desde janeiro de 2026 ou busque o paciente pelo nome.</p></div>
      <FindHistoricalAgreement unit={unit} onOpen={setSelected} />
    </div>}
    {data && <RenegotiationsBoard {...data} unit={unit} onOpen={row => setSelected(row.id)} onRefresh={refresh} busy={busy} />}
    {selected && <RenegotiationEditor key={selected} id={selected} onClose={() => setSelected(undefined)}
      onSaved={() => { setSelected(undefined); refresh(); }} />}
  </div>;
}
