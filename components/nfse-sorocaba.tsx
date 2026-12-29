"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, Eye, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { atSP, money, spDay, when } from "@/lib/payables";
import { periodName } from "@/lib/monthly-closing";
import { nfsePageSize, nfsePfxLimit, nfsePosition, nfseProblem, type NfsePosition } from "@/lib/nfse-beta";

const card = "surface-card grid min-w-0 gap-4 rounded-[20px] p-4 @xl:p-5";
const small = "text-[13px] leading-relaxed text-[#52695e]";
const row = "flex flex-wrap items-center justify-between gap-3";
const field = "block min-h-10 w-full min-w-0 rounded-xl border border-[#cad9d0] bg-white px-3 py-2 text-sm font-normal";
const mode = "rounded-xl px-3 py-2 text-sm font-medium hover:bg-[#f1f6f2] aria-pressed:bg-[#123d32] aria-pressed:text-white";

type Operation = { action: "read"; month?: string; offset?: number } | { action: "disconnect" } |
  { action: "connect"; file: File; passphrase: string; consent: true };

export function NfseSorocaba({ children }: { children: ReactNode }) {
  const [live, setLive] = useState(false);
  return <div className="@container grid min-w-0 gap-4 text-[#16392e]">
    <div className={row}>
      <div role="group" aria-label="Origem das notas fiscais" className="flex flex-wrap rounded-2xl border border-[#dfe5df] bg-white p-1">
        <button type="button" className={mode} aria-pressed={!live} onClick={() => setLive(false)}>Simulação</button>
        <button type="button" className={mode} aria-pressed={live} onClick={() => setLive(true)}>NFS-e real · Sorocaba</button>
      </div>
      {live && <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#176144]">
        <Eye className="size-4"/>Consulta fiscal · Sem baixa automática</span>}
    </div>
    {live ? <LiveNotes/> : children}
  </div>;
}

async function bodyFor(op: Operation) {
  if (op.action !== "connect") return JSON.stringify(op);
  const bytes = new Uint8Array(await op.file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  bytes.fill(0);
  return JSON.stringify({ action: op.action, pfx: btoa(binary), passphrase: op.passphrase, consent: op.consent });
}

function LiveNotes() {
  const [data, setData] = useState<NfsePosition>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Operation["action"] | null>("read");
  const pending = useRef<AbortController | null>(null);
  const run = useCallback(async (op: Operation) => {
    if (pending.current) return;
    const job = new AbortController();
    pending.current = job;
    setBusy(op.action);
    setError("");
    try {
      const body = await bodyFor(op);
      if (job.signal.aborted) return;
      const response = await fetch("/api/hub/nfse", {
        method: "POST", redirect: "error", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Lyvra-Mode": "beta" },
        body, signal: job.signal,
      });
      const result = await response.json().catch(() => null);
      if (job.signal.aborted) return;
      if (!response.ok) {
        const denied = response.status === 401 || response.status === 403 || result?.error === "forbidden";
        if (denied || op.action !== "connect") setData(undefined);
        setError(nfseProblem(denied ? "forbidden" : result?.error));
        return;
      }
      const snapshot = nfsePosition.parse(result);
      if (op.action === "read" && ((op.month && op.month !== snapshot.month) ||
          (op.offset ?? 0) !== snapshot.offset)) throw Error();
      setData(snapshot);
    } catch {
      if (!job.signal.aborted) {
        setData(undefined);
        setError(nfseProblem("unavailable"));
      }
    } finally {
      if (pending.current === job) {
        pending.current = null;
        setBusy(null);
      }
    }
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void run({ action: "read" }), 0);
    return () => {
      window.clearTimeout(first);
      pending.current?.abort();
      pending.current = null;
    };
  }, [run]);

  const read = (month?: string, offset = 0) => void run({ action: "read", month, offset });
  const loading = busy === "connect" ? "Verificando certificado…" : busy === "disconnect" ? "Desconectando…" : "Consultando…";
  return <div aria-busy={!!busy} className="grid min-w-0 gap-4">
    <section className={card}>
      <div className={row}>
        <div>
          <p className="eyebrow">Ambiente nacional · Sorocaba</p>
          <h2 className="font-display mt-1 text-xl font-semibold tracking-tight">Notas fiscais de serviço emitidas</h2>
          {data && <p className={small}>CNPJ com final {data.issuerSuffix} · {data.connected ? "Certificado conectado" : "Sem conexão"}</p>}
        </div>
        <Button type="button" variant="outline" className="rounded-xl" disabled={!!busy} onClick={() => read(data?.month, data?.offset)}>
          <RefreshCw className={busy ? "animate-spin" : ""}/>{busy ? loading : "Atualizar leitura"}
        </Button>
      </div>
      {error && <p className="flex gap-2 rounded-xl bg-[#fff4da] p-3 text-sm text-[#774415]" role="alert">
        <AlertCircle className="size-5 shrink-0"/>{error}
      </p>}
      {data && (data.connected ?
        <Connection data={data} busy={!!busy} disconnect={() => void run({ action: "disconnect" })}/> :
        <Connect busy={!!busy} run={run}/>)}
    </section>
    {data && (data.connected || data.lastSuccess || data.total > 0) &&
      <Invoices data={data} busy={!!busy} read={read}/>}
  </div>;
}

function Connect({ busy, run }: { busy: boolean; run: (op: Operation) => void }) {
  const fileField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const consentField = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const file = fileField.current?.files?.[0];
    const passphrase = passwordField.current?.value;
    const consent = consentField.current?.checked;
    // Never keep credentials in React state, URLs, storage or the form after submission.
    event.currentTarget.reset();
    if (!window.isSecureContext) return setError("Abra o LYVRA pelo Hub em uma conexão segura.");
    if (!file || !/\.pfx$/i.test(file.name) || file.size < 1 || file.size > nfsePfxLimit) {
      return setError("Selecione um arquivo .pfx de até 256 KB.");
    }
    if (!passphrase || passphrase.length > 1024 || !consent) return setError("Informe a senha e confirme a autorização.");
    setError("");
    run({ action: "connect", file, passphrase, consent });
  }

  return <form onSubmit={connect} autoComplete="off" className="grid min-w-0 gap-4 border-t pt-4">
    <div>
      <h3 className="flex items-center gap-2 font-semibold"><LockKeyhole className="size-4"/>Conectar certificado de Sorocaba</h3>
      <p className={small}>Confira o final do CNPJ acima. Use o certificado da clínica apenas neste formulário.</p>
    </div>
    <div className="grid min-w-0 gap-3 @2xl:grid-cols-2">
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">Arquivo .pfx de até 256 KB
        <input ref={fileField} type="file" required accept=".pfx" disabled={busy}
          className={field + " truncate file:mr-3 file:cursor-pointer file:font-medium file:text-[#176144]"}/>
      </label>
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">Senha do certificado
        <input ref={passwordField} type="password" required autoComplete="off" maxLength={1024} disabled={busy} className={field}/>
      </label>
    </div>
    <label className="flex items-start gap-2.5 rounded-xl bg-[#f2f7f4] p-3 text-sm leading-relaxed">
      <input ref={consentField} type="checkbox" required disabled={busy} className="mt-1 size-4 shrink-0 accent-[#176144]"/>
      Autorizo o LYVRA a guardar o certificado e a senha no cofre do servidor e a consultar automaticamente as NFS-e de Sorocaba, mesmo com o sistema fechado.
    </label>
    {error && <p role="alert" className="text-sm text-[#8a3d22]">{error}</p>}
    <div className={row}>
      <p className={small}>Este piloto não emite nem cancela notas. Os boletos ficam inalterados.</p>
      <Button type="submit" className="rounded-xl bg-[#123d32] text-white hover:bg-[#1a5244]" disabled={busy}>
        <ShieldCheck/>Conectar certificado
      </Button>
    </div>
  </form>;
}

function Connection({ data, busy, disconnect }: { data: NfsePosition; busy: boolean; disconnect: () => void }) {
  const status = data.latest === "success" ? "Sincronização automática ativa." :
    data.latest === "running" ? "Consulta em andamento." :
    data.latest === "more" ? "O histórico continua sendo carregado em segundo plano." : nfseProblem(data.latest);
  return <div className="grid gap-3">
    <div className={row}>
      <div className={small}>
        <p className="font-semibold text-[#183c31]" role="status">{status}</p>
        {data.expiresAt && <p>Validade informada até {atSP(data.expiresAt)}.</p>}
        {data.nextTry && <p>Próxima consulta prevista para {atSP(data.nextTry)}.</p>}
      </div>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="outline" disabled={busy} className="rounded-xl">Desconectar</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desconectar o certificado de Sorocaba?</AlertDialogTitle>
            <AlertDialogDescription>O LYVRA vai remover o certificado e a senha do cofre e interromper as consultas automáticas. As notas já importadas continuarão disponíveis.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={disconnect}>Confirmar desconexão</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
    <p className={small}>Atualizar leitura mostra os dados já importados. Os horários seguem o fuso de São Paulo.</p>
  </div>;
}

const statusLabels = { active: "Ativa", cancelled: "Cancelada", replaced: "Substituída" };
const matchLabels = { candidate: "Possível vínculo", ambiguous: "Vínculo ambíguo", unmatched: "Sem correspondência", none: "Sem comparação" };

function Invoices({ data, busy, read }: { data: NfsePosition; busy: boolean; read: (month: string, offset?: number) => void }) {
  const { items, month, offset, total } = data;
  return <section className={card}>
    <div className={row}>
      <div>
        <h3 className="font-display text-lg font-semibold">Emissões de {periodName(month)}</h3>
        <p className={small}>{!data.connected && "Histórico · Consultas pausadas. "}
          {data.lastSuccess ? "Última leitura válida em " + atSP(data.lastSuccess) : "Aguardando a primeira leitura."}</p>
      </div>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Mês de emissão
        <input type="month" min="2000-01" value={month} max={spDay().slice(0, 7)} disabled={busy} className={field}
          onChange={e => { if (e.target.value && e.target.validity.valid) read(e.target.value); }}/>
      </label>
    </div>
    <dl className="grid min-w-0 gap-2 @2xl:grid-cols-3">
      {([["Valor das notas ativas", money(data.activeCents)], ["Notas ativas", data.activeCount + " de " + total],
        ["Possíveis vínculos com boletos", data.matchedCount]] as const).map(([name, value], i) =>
        <div key={name} className={"min-w-0 rounded-2xl p-4 " + (i === 0 ? "bg-[#123d32] text-white" : "bg-[#f2f7f4]")}>
          <dt className="text-sm">{name}</dt>
          <dd className="mt-1 break-words font-display text-xl font-semibold tabular-nums">{value}</dd>
        </div>)}
    </dl>
    <p className={small}>A comparação considera o CPF ou CNPJ do pagador, o valor exato e a data da baixa do boleto no Clinicorp. A data precisa coincidir com a emissão ou a competência da nota. Cada vínculo é uma sugestão para conferência.</p>
    {items.length === 0 ? <p className="border-t pt-4 text-sm" role="status">
      {total ? "A lista mudou. Volte à primeira página." : "Nenhuma nota importada para este mês. A consulta depende dos dados disponíveis no ambiente nacional."}
    </p> : <ul aria-label="NFS-e emitidas em Sorocaba" className="divide-y border-y">
      {items.map((item, index) => <li key={index} className="grid min-w-0 gap-2 py-3 text-sm @sm:grid-cols-2 @4xl:grid-cols-4">
        <div>
          <p className="font-semibold">NFS-e nº {item.number}</p>
          <span className={item.status === "active" ? "text-[#176144]" : "text-amber-900"}>{statusLabels[item.status]}</span>
        </div>
        <div>
          <p>Emissão · {when(item.issuedOn)}</p>
          <p className={small}>Competência · {when(item.competence)}</p>
        </div>
        <div>
          <p>{matchLabels[item.match]}</p>
          {item.paidOn && <p className={small}>Baixa · {when(item.paidOn)}</p>}
        </div>
        <p className="break-words font-semibold tabular-nums @sm:text-right">{money(item.cents)}</p>
      </li>)}
    </ul>}
    {total > 0 && <div className={row}>
      <p className={small} role="status">{items.length > 0 && (offset + 1) + "–" + (offset + items.length) + " de " + total}</p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={busy || !offset} onClick={() => read(month, items.length ? offset - nfsePageSize : 0)}>
          <ChevronLeft/>{items.length ? "Anterior" : "Primeira página"}
        </Button>
        <Button type="button" variant="outline" disabled={busy || offset + items.length >= total} onClick={() => read(month, offset + nfsePageSize)}>
          Próxima<ChevronRight/>
        </Button>
      </div>
    </div>}
  </section>;
}
