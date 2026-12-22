"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { AgreementChange, AgreementDetail } from "@/lib/renegotiations";
import { RenegotiationDetail } from "@/components/renegotiation-detail";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";

export function RenegotiationEditor({ id, onClose, onSaved, initialNote, initialAction }: {
  id: string;
  onClose: () => void;
  onSaved: () => void;
  initialAction?: "contact" | "close";
  initialNote?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<AgreementDetail>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    async function fetchDetail() {
      try {
        const { data, error } = await getSupabaseBrowserClient().rpc("get_renegotiation", { p_id: id }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        const record = data as unknown as AgreementDetail;
        if (error || (!record?.row?.id || (record.row.id !== id && !(id.startsWith("c:") && record.row.parts.length))) || !Array.isArray(record?.choices)) throw new Error();
        setDetail(record);
      } catch { if (!controller.signal.aborted) setFailed(true); }
    }
    void fetchDetail();
    return () => controller.abort();
  }, [id, attempt]);

  async function save(change: AgreementChange) {
    if (!detail || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc("save_renegotiation", {
        p_id: detail.row.id, p_revision: detail.row.revision, p_change: change,
      });
      if (error || data !== detail.row.id) {
        if (error && ["22023", "42501", "40001", "55000"].includes(error.code)) {
          toast.error(error.message);
          return;
        }
        throw new Error();
      }
      toast.success(change.action === "close" ? "Acordo registrado em Renegociações." : "Histórico atualizado.");
      onSaved();
    } catch {
      toast.error("Não foi possível confirmar a gravação. Confira o histórico antes de repetir.");
    } finally { pending.current = false; setBusy(false); }
  }

  if (!detail) return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent>
      <DialogTitle>Renegociação</DialogTitle>
      <DialogDescription role="status">{failed ? "Não foi possível abrir a ficha. Confira o acesso à unidade e se o caso ainda está disponível." : "Conferindo os boletos do paciente…"}</DialogDescription>
      {failed && <Button onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Tentar de novo</Button>}
    </DialogContent>
  </Dialog>;
  return <RenegotiationDetail detail={detail} busy={busy} initialNote={initialNote} initialAction={initialAction}
    onSave={save} onClose={() => { if (!pending.current) onClose(); }} />;
}
