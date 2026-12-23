"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { recordTime, spToday } from "@/lib/finance-routines";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const schema=z.object({
  history:z.array(z.object({day:z.string(),actor:z.string(),at:z.string()})),
  canRegister:z.boolean(),
});

export function CollectionReview({caseId}:{caseId:number}){
  const [data,setData]=useState<z.infer<typeof schema>>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(true);
  const version=useRef(0);
  const run=useCallback(async(register=false)=>{
    const id=++version.current;
    setBusy(true);setError("");
    try{
      const response=await getSupabaseBrowserClient().rpc("collection_review",{p_case_id:caseId,p_register:register});
      if(id!==version.current)return;
      if(response.error)throw Error();
      setData(schema.parse(response.data));
    }catch{
      if(id===version.current)setError(register?"Confira o histórico antes de repetir o registro.":"Não foi possível consultar as análises deste boleto.");
    }finally{
      if(id===version.current)setBusy(false);
    }
  },[caseId]);
  const invalidate=useCallback(()=>{version.current++;},[]);
  useEffect(()=>{
    const timer=window.setTimeout(()=>void run(),0);
    return ()=>{window.clearTimeout(timer);invalidate();};
  },[run,invalidate]);
  return <section className="rounded-2xl border border-[#d9e4dc] p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-semibold text-[#1d3c32]">Análise individual do boleto</h3>
      {error?<Button variant="outline" size="sm" onClick={()=>void run()}>Atualizar análises</Button>
        :data?.canRegister&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(true)}>Registrar análise</Button>}
    </div>
    <p className="mt-2 text-xs leading-5 text-[#53665b]">Registre quando terminar a revisão. Isso conta nas metas e mantém a cobrança e o saldo como estão.</p>
    <p role="status" className="mt-2 text-xs font-medium text-[#255240]">
      {error||(busy?"Consultando…":data?.canRegister?"Disponível para análise hoje.":data?.history[0]?.day===spToday()?"Análise registrada hoje.":"Aguardando conferência do saldo.")}
    </p>
    {!!data?.history.length&&<details className="mt-2 text-xs text-[#3d5347]">
      <summary className="cursor-pointer break-words">Última análise · {data.history[0].actor} · {recordTime(data.history[0].at)}</summary>
      <ul className="mt-2 max-h-36 space-y-2 overflow-auto">{data.history.map(row=><li key={row.day}>{recordTime(row.at)} · {row.actor}</li>)}</ul>
    </details>}
  </section>;
}
