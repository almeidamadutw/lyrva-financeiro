"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const statusLabels = {
  preparing: "Preparando a imagem do lembrete.",
  submitting: "Enviando o teste para a Meta.",
  accepted: "A Meta aceitou o teste. Aguardando confirmação de entrega.",
  unconfirmed: "A Meta ainda não confirmou o envio. Atualize o status antes de testar de novo.",
  sent: "WhatsApp confirmou o envio. Aguardando confirmação de entrega.",
  delivered: "WhatsApp confirmou a entrega no contato interno.",
  read: "WhatsApp confirmou a leitura pelo contato interno.",
  failed: "O teste falhou.",
} as const;

type TestStatus = keyof typeof statusLabels;
type TestResult = { id: string; status: TestStatus; errorCode: string | null };
type TestInfo = {
  ok: true;
  ready: boolean;
  imageReady: boolean;
  recipientEnding: string | null;
  test: TestResult | null;
};

const reasonMessages: Record<string, string> = {
  not_ready: "O teste interno ainda precisa de uma configuração da unidade.",
  image_missing: "Cadastre a imagem do lembrete para esta unidade.",
  recipient_missing: "Cadastre o número interno de teste para esta unidade.",
  already_running: "Há um teste em andamento. Atualize o status para acompanhar.",
};

export function WhatsAppReminderTest({ unitCode, disabled }: { unitCode: string; disabled: boolean }) {
  const [info, setInfo] = useState<TestInfo | null>(null);
  const [pendingAction, setPendingAction] = useState<"status" | "send" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef(false);
  const retryId = useRef<string | null>(null);

  const run = useCallback(async (action: "status" | "send") => {
    if (pending.current) return;
    pending.current = true;
    setPendingAction(action);
    setNotice(null);

    try {
      if (action === "send") retryId.current ??= crypto.randomUUID();
      const { data, error } = await getSupabaseBrowserClient().functions.invoke("whatsapp-reminder-internal-test", {
        body: { action, unit_code: unitCode, ...(action === "send" ? { request_id: retryId.current } : {}) },
      });
      if (error) throw error;

      if (data?.ok === false && typeof data.reason === "string") {
        if (action === "send") retryId.current = null;
        setNotice(Object.hasOwn(reasonMessages, data.reason) ? reasonMessages[data.reason] : "O teste interno não está disponível para esta unidade.");
        return;
      }
      if (data?.ok !== true || typeof data.ready !== "boolean" || typeof data.imageReady !== "boolean") throw new Error();
      setInfo(data as TestInfo);
      if (action === "send" || (retryId.current && data.test?.id === retryId.current)) retryId.current = null;
    } catch {
      setNotice(action === "send"
        ? "O LYVRA não recebeu a resposta do teste. Use Repetir solicitação para consultar a mesma tentativa."
        : "Não foi possível consultar o teste interno agora.");
    } finally {
      pending.current = false;
      setPendingAction(null);
    }
  }, [unitCode]);

  useEffect(() => { void run("status"); }, [run]);

  const test = info?.test;
  const status = test?.status;
  const statusText = status && Object.hasOwn(statusLabels, status) ? statusLabels[status] : null;
  const recipient = info?.recipientEnding;
  const recipientVisible = typeof recipient === "string" && /^\d{4}$/.test(recipient);
  const waiting = status === "preparing" || status === "submitting";
  const canSend = Boolean(info?.ready && info.imageReady && recipientVisible && !disabled && !waiting && !pendingAction);

  return (
    <div className="mt-3 border-t border-[#dde8e0] pt-3">
      <h4 className="text-sm font-semibold text-[#223c2b]">Teste interno do lembrete</h4>
      {info && (
        <p className="mt-1 text-xs leading-5 text-[#64766a]">
          {recipientVisible ? `Contato interno final ${recipient}.` : "Contato interno pendente."}{" "}
          {info.imageReady ? "Imagem disponível." : "Imagem pendente."}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!canSend} onClick={() => void run("send")}>
          <Send />
          {pendingAction === "send" ? "Solicitando..." : retryId.current ? "Repetir solicitação" : "Enviar teste interno"}
        </Button>
        <Button size="sm" variant="ghost" disabled={Boolean(pendingAction || disabled)} onClick={() => void run("status")}>
          <RefreshCw className={pendingAction === "status" ? "animate-spin" : undefined} /> Atualizar status
        </Button>
      </div>
      <p role="status" className="mt-2 text-xs leading-5 text-[#4c6153]">
        {notice || statusText || (info ? "Nenhum teste registrado." : "Consultando teste interno...")}
      </p>
    </div>
  );
}
