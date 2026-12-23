"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ArrowDownLeft, ArrowUpRight, ListFilter, PencilLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { balances, byCategory, methodLabels, readCents, manualRevenue, revenueLabel, revenueNotice } from "@/lib/finance-book";
import type { Basis, Book, Flow } from "@/lib/finance-book";
import { currency, dateTime, periodName } from "@/lib/monthly-closing";

const amount = (cents: number|null) => cents == null ? "Pendente" : currency(cents);
const percent = (n: number) => n.toLocaleString("pt-BR",{maximumFractionDigits:2})+"%";
const date = (day: string) => day.split("-").reverse().join("/");
const panel = "surface-card min-w-0 rounded-[20px] p-5";
const heading = "font-display text-xl font-semibold";
const muted = "text-[13px] leading-relaxed text-[#556c60]";
const input = "min-h-10 w-full rounded-xl border border-[#d5e1da] bg-white px-3 py-2 text-[14px] text-[#173e33] outline-[#126346]";
const tabStyle = "h-10 flex-none rounded-xl px-3 text-[14px] data-[state=active]:bg-[#143c31] data-[state=active]:text-white";

type Props = {
  unit:{code:string;name:string}; month:string; beta:boolean; book?:Book;
  editable:boolean; refresh:()=>void; children:ReactNode; tab:string; onTab:(tab:string)=>void;
};

function Stat({ title, value, sub, lead=false }: {title:string;value:string;sub?:string;lead?:boolean}) {
  return <div className={"min-w-0 rounded-[18px] border p-5 "+(lead?"border-[#103c32] bg-[#103c32] text-white":"border-[#dfe8e1] bg-white")}>
    <p className="text-[14px]">{title}</p>
    <p className="my-1.5 break-words font-display text-[clamp(19px,2.3cqw,29px)] font-semibold tracking-tight tabular-nums">{value}</p>
    {sub && <p className={"text-[13px] "+(lead?"text-[#b9e5d3]":"text-[#53675e]")}>{sub}</p>}
  </div>;
}

export function FinanceBook(props:Props) {
  const {book,children,onTab,tab,unit,month}=props;
  if(!book) return <>{children}</>;
  const {source,basis}=book;
  const {change,profit,margin,partial}=balances(book);
  const current=tab==="profit"&&!basis?"overview":tab;
  const edit=props.editable && basis && source && !book.failed
    ? <EditBasis key={basis.revision} {...props} basis={basis} /> : null;
  const unavailable=<p className={panel}>Aguardando o relatório do Clinicorp para {unit.name} em {periodName(month)}. A importação é automática.</p>;
  return <Tabs value={current} onValueChange={onTab} className="min-w-0 gap-4 text-[14px]">
    <TabsList aria-label="Análises do fechamento" className="h-auto! max-w-full flex-wrap justify-start gap-1 rounded-2xl border border-[#dfe8e1] bg-white p-1">
      <TabsTrigger className={tabStyle} value="overview">Conferência</TabsTrigger>
      <TabsTrigger className={tabStyle} value="expenses">Despesas gerais</TabsTrigger>
      <TabsTrigger className={tabStyle} value="cash">Fluxo de caixa</TabsTrigger>
      {basis && <TabsTrigger className={tabStyle} value="profit">Lucro líquido</TabsTrigger>}
    </TabsList>
    {source?.excludedAccount && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
      O resumo inclui lançamento profissional sem vínculo confirmado com esta unidade. Ele ficou fora das despesas. Confira o lançamento no Clinicorp antes de fechar.
    </p>}
    <TabsContent value="overview" className="grid min-w-0 gap-4">
      {source && <div className={"grid gap-3 "+(basis?"@3xl:grid-cols-3":"@xl:grid-cols-2")}>
        <Stat title="Despesas pagas" value={amount(source.outCents)} sub="Saídas registradas no Clinicorp" />
        <Stat title="Variação do caixa" value={amount(change)} sub={book.failed?"Prévia em conferência":"Entradas menos saídas"} />
        {basis && <Stat title="Lucro líquido gerencial" value={amount(profit)} sub={book.failed?"Aguardando conciliação":profit===null?"Confira a base na aba Lucro líquido":partial?"Prévia parcial":margin===null?"Por competência":"Margem de "+percent(margin)} />}
      </div>}
      {children}
    </TabsContent>
    {current!=="overview" && source && <div className="flex flex-wrap items-center justify-between gap-2">
      <p className={muted}>{unit.name} · {periodName(month)} · Clinicorp até {book.throughDay ? date(book.throughDay) : "—"} · Atualizado em {dateTime(book.checkedAt)}</p>
      {current!=="expenses" && edit}
    </div>}
    <TabsContent value="expenses" className="min-w-0">
      {source?<Expenses source={source} month={month} />:unavailable}
    </TabsContent>
    <TabsContent value="cash" className="min-w-0">
      {source?<CashFlow book={book} source={source} />:unavailable}
    </TabsContent>
    {basis && <TabsContent value="profit" className="min-w-0">
      {source?<Profit book={book} basis={basis} source={source} />:unavailable}
    </TabsContent>}
  </Tabs>;
}

function Expenses({source,month}:{source:Flow;month:string}) {
  const [category, choose]=useState("");
  const [filter, setFilter]=useState("all");
  const groups=byCategory(source.expenses);
  const filtered=source.expenses.filter(row=>(!category||row.category===category) && (filter==="all" ||
    (filter==="current" ? row.competence===month : filter==="none" ? !row.competence : row.competence && row.competence!==month)));
  const sum=filtered.reduce((total,r)=>total+r.cents,0);
  return <div className="grid gap-4">
    <div className="grid gap-3 @2xl:grid-cols-3">
      <Stat title="Despesas pagas no mês" lead value={amount(source.outCents)} sub={groups.length+" categorias"} />
      <Stat title="Saídas previstas" value={amount(source.forecastOutCents)} sub="Previsão informada pelo Clinicorp" />
      <Stat title="Maior categoria" value={groups.length?amount(groups[0].cents):"—"} sub={groups[0]?.category} />
    </div>
    <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section className={panel}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className={heading}>Por categoria</h2>
          <button className="text-[13px] font-medium underline underline-offset-4" onClick={()=>choose("")}>Ver todas</button>
        </div>
        <p className={muted}>Selecione uma categoria para conferir os pagamentos.</p>
        <div className="mt-3 grid gap-1">
          {groups.map(row=><button type="button" key={row.category} aria-pressed={category===row.category}
            onClick={()=>choose(category===row.category?"":row.category)}
            className="min-w-0 rounded-xl px-2 py-2.5 text-left hover:bg-[#f3f7f4] aria-pressed:bg-[#e6f3ea]">
            <span className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="break-words">{row.category}</span><strong className="tabular-nums">{amount(row.cents)}</strong>
            </span>
            <span className="block h-1.5 overflow-hidden rounded-full bg-[#e7eeea]">
              <span className="block h-full rounded-full bg-[#16825c]" style={{width:100*row.cents/source.outCents+"%"}} />
            </span>
          </button>)}
          {!groups.length && <p className={muted}>Nenhuma despesa paga no período.</p>}
        </div>
      </section>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={heading}>Pagamentos</h2>
          <label className="flex max-w-full items-center gap-1"><ListFilter className="size-4" />
            <select className={input} aria-label="Competência da despesa" value={filter} onChange={e=>setFilter(e.target.value)}>
              <option value="all">Todas as competências</option><option value="current">Do mês selecionado</option>
              <option value="other">De outros meses</option><option value="none">Sem competência</option>
            </select>
          </label>
        </div>
        <div className="my-4 flex flex-wrap justify-between gap-2 rounded-xl bg-[#edf5ef] p-3">
          <span>{category||"Todas as categorias"}</span><strong>{amount(sum)}</strong>
        </div>
        <p className={muted}>Valores agrupados por data de pagamento, categoria e competência. As correções são feitas no Clinicorp.</p>
        <div className="@container mt-2 max-h-[510px] overflow-auto">
          <table className="w-full text-left text-[13px] @max-sm:table-fixed">
            <thead className="sticky top-0 bg-white"><tr><th className="w-12 py-3 pr-2">Data</th><th className="pr-2">Categoria<span className="@sm:hidden"> e mês</span></th><th className="hidden pr-2 @sm:table-cell">Competência</th><th className="w-[40%] text-right @sm:w-auto">Valor</th></tr></thead>
            <tbody>{filtered.map(row=><tr key={JSON.stringify([row.day,row.category,row.competence])} className="border-t border-[#e2eae5]">
              <td className="whitespace-nowrap py-3 pr-3">{date(row.day).slice(0,5)}</td>
              <td className="pr-2 [overflow-wrap:anywhere]">{row.category}
                <span className="block text-xs text-[#546e60] @sm:hidden">{row.competence?date(row.competence).slice(3):"Pendente"}</span>
              </td>
              <td className="hidden @sm:table-cell">{row.competence?date(row.competence).slice(3):"Pendente"}</td>
              <td className="text-right tabular-nums @max-sm:text-[12px]">{amount(row.cents)}</td>
            </tr>)}</tbody>
          </table>
          {!filtered.length && <p className="py-6 text-center">Sem pagamentos para estes filtros.</p>}
        </div>
      </section>
    </div>
  </div>;
}

function CashFlow({book,source}:{book:Book;source:Flow}) {
  const {days,change,final,methodGap}=balances(book);
  const [focus, setFocus]=useState("");
  const selected=days.find(d=>d.day===focus)??days.at(-1);
  const peak=Math.max(1,...days.map(d=>Math.max(d.inCents,d.outCents)));
  const opening=final==null?null:book.basis?.openingCents;
  return <div className="grid min-w-0 gap-4">
    <div className="grid gap-3 @2xl:grid-cols-3">
      <Stat title={source.incomeReview?"Entradas em conferência":"Entradas"} value={amount(source.inCents)} sub={"Previsão de entradas · "+amount(source.forecastInCents)}/>
      <Stat title="Saídas" value={amount(source.outCents)} sub={"Previsão de saídas · "+amount(source.forecastOutCents)}/>
      <Stat title="Variação do caixa" value={amount(change)} lead sub={book.failed?"Prévia em conferência":"Valores realizados no período"} />
    </div>
    <div className="grid min-w-0 gap-4 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={heading}>Movimento diário</h2>
          <span className="flex items-center gap-3 text-[13px]">
            <span className="flex items-center gap-1"><ArrowDownLeft className="size-4 text-[#158058]"/>Entradas</span>
            <span className="flex items-center gap-1"><ArrowUpRight className="size-4 text-[#b05532]"/>Saídas</span>
          </span>
        </div>
        {selected ? <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f5f8f5] p-3 tabular-nums" aria-live="polite">
            <strong>{date(selected.day)}</strong>
            <span className="text-[#0b6b46]">+ {amount(selected.inCents)}</span>
            <span className="text-[#a24425]">− {amount(selected.outCents)}</span>
          </div>
          <div className="mt-3 overflow-x-auto">
            <div className="flex h-48 min-w-[440px] border-b border-[#d3e2d9] bg-[repeating-linear-gradient(0deg,transparent_0,transparent_calc(25%_-_1px),#eef3ef_calc(25%_-_1px),#eef3ef_25%)]">
              {days.map(row=><button type="button" key={row.day} aria-pressed={row.day===selected.day}
                className="flex min-w-0 flex-1 items-end justify-center gap-px rounded-t-md px-px hover:bg-[#f0f5f1] aria-pressed:bg-[#dfede4]"
                aria-label={date(row.day)+" entradas "+amount(row.inCents)+" saídas "+amount(row.outCents)}
                onMouseEnter={()=>setFocus(row.day)} onFocus={()=>setFocus(row.day)} onClick={()=>setFocus(row.day)}>
                <span className="w-[36%] max-w-4 rounded-t-sm bg-[#158058]" style={{height:row.inCents?Math.max(1,95*row.inCents/peak)+"%":"0"}}/>
                <span className="w-[36%] max-w-4 rounded-t-sm bg-[#c9744b]" style={{height:row.outCents?Math.max(1,95*row.outCents/peak)+"%":"0"}}/>
              </button>)}
            </div>
            <div className="flex min-w-[440px] pt-1 text-center text-[11px] text-[#5f7569]">
              {days.map((d,i)=><span key={d.day} className="min-w-0 flex-1">{days.length<20||i%2===0?d.day.slice(-2):""}</span>)}
            </div>
          </div>
          <p className={"mt-3 "+muted}>Toque nas barras para conferir os dias com movimento. As previsões ficam fora do saldo.</p>
        </>:<p className="mt-5">Nenhuma movimentação no período.</p>}
      </section>
      <section className={panel}>
        <h2 className={heading}>Formas de entrada</h2>
        {source.incomeReview && <p className={muted}>Valores informados pelo fluxo do Clinicorp, em conferência.</p>}
        <dl className="mt-3 grid divide-y divide-[#e6ece7]">
          {Object.entries(methodLabels).map(([key,label])=><Pair key={key} label={label} value={source.methods[key]!=null?amount(source.methods[key]):"—"}/>)}
        </dl>
        {methodGap!==null && methodGap!==0 && <p className="mt-2 rounded-xl bg-[#f2f6f2] p-3 text-[13px] leading-relaxed">
          {methodGap>0 ? "O fluxo do Clinicorp inclui "+amount(methodGap)+" sem detalhamento por forma de entrada."
            : "As formas informadas pelo Clinicorp superam o total do fluxo em "+amount(-methodGap)+"."} A divisão por forma não altera o total.
        </p>}
      </section>
    </div>
    <section className={panel}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className={heading}>Extrato do período</h2>
        {book.basis && <p>Saldo inicial <strong>{amount(book.basis.openingCents)}</strong> · Saldo final <strong>{amount(final)}</strong></p>}
      </div>
      <div className="@container max-h-[390px] overflow-auto">
        <table className="w-full text-right text-[14px] tabular-nums @max-md:block">
          <thead className="sticky top-0 bg-white @max-md:hidden"><tr><th className="py-3 text-left">Dia</th><th>Entradas</th><th>Saídas</th><th>Variação</th><th>{opening==null?"Acumulado":"Saldo"}</th></tr></thead>
          <tbody className="@max-md:block">{days.map(row=><tr key={row.day} className={"border-t border-[#e3ebe6] @max-md:grid @max-md:grid-cols-2 @max-md:gap-2 @max-md:p-3 @max-md:text-left "+(row.day===selected?.day?"bg-[#edf5ef]":"")}>
            <td className="col-span-2 text-left font-medium @md:py-3">{date(row.day).slice(0,5)}</td>
            <td><span className="block text-xs @md:hidden">Entradas</span>{amount(row.inCents)}</td>
            <td><span className="block text-xs @md:hidden">Saídas</span>{amount(row.outCents)}</td>
            <td><span className="block text-xs @md:hidden">Variação</span>{amount(row.inCents-row.outCents)}</td>
            <td><span className="block text-xs @md:hidden">{opening==null?"Acumulado":"Saldo"}</span>{amount(row.balance)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {book.failed ? <p className={"mt-3 "+muted}>O acumulado mostra apenas a variação provisória enquanto o caixa está em conferência.</p>
        : opening==null && <p className={"mt-3 "+muted}>O acumulado mostra apenas a variação desde o início do mês. A gestão pode informar o saldo inicial.</p>}
    </section>
  </div>;
}

function Pair({label,value}:{label:string;value:string}) {
  return <div className="flex flex-wrap items-baseline justify-between gap-1 py-2.5">
    <dt className="text-[#526b5f]">{label}</dt><dd className="font-medium tabular-nums">{value}</dd>
  </div>;
}

function Profit({book,basis:b,source}:{book:Book;basis:Basis;source:Flow}) {
  const {profit,costs,margin,partial}=balances(book);
  return <div className="grid gap-4">
    <div className="grid gap-3 @2xl:grid-cols-3">
      <Stat title="Receita reconhecida" value={amount(b.revenueCents)} sub={revenueLabel(b)} />
      <Stat title="Custos e despesas" value={amount(costs)} sub="Por competência, com ajustes" />
      <Stat title={profit!==null&&profit<0?"Prejuízo líquido gerencial":"Lucro líquido gerencial"} value={amount(profit)} lead
        sub={profit===null?"Aguardando conferência":(partial?"Prévia parcial · ":b.revenueSource==="clinicorp"?"Prévia · ":"")+(margin===null?"Sem margem calculável":"Margem de "+percent(margin))} />
    </div>
    <div className="grid gap-4 @3xl:grid-cols-2">
      <section className={panel}>
        <h2 className={heading}>Como chegamos ao resultado</h2>
        <dl className="my-3 grid divide-y divide-[#e5eee7]">
          <Pair label="Receita do período" value={amount(b.revenueCents)} />
          <Pair label="− Despesas da competência" value={amount(b.expenseCents)}/>
          <Pair label="− Custos adicionais" value={amount(b.extraCostsCents)}/>
          <Pair label="+ Valores excluídos das despesas" value={amount(b.excludedCents)}/>
          <Pair label="Resultado líquido" value={amount(profit)}/>
        </dl>
        {b.note && <p className="rounded-xl bg-[#f3f7f4] p-3 break-words">{b.note}</p>}
        {b.excludedCents>b.expenseCents && <p role="alert">Revise as exclusões. Elas superam as despesas atualizadas.</p>}
        <p className={"mt-2 "+muted}>O lucro é uma apuração gerencial. Confira impostos, taxas, folha e custos ainda não lançados antes de concluir.</p>
      </section>
      <section className={panel}>
        <h2 className={heading}>Conferência com o Clinicorp</h2>
        <dl className="my-3 grid divide-y divide-[#e5eee7]">
          {b.revenueSource && <Pair label="Serviços executados" value={amount(b.automaticRevenueCents??null)}/>}
          <Pair label="Entradas de caixa" value={book.failed||source.incomeReview?"Em conferência":amount(source.inCents)}/>
          <Pair label="Vendas informadas" value={amount(source.salesCents)}/>
          <Pair label="Despesas pagas no mês" value={amount(source.outCents)}/>
          <Pair label="Pagas sem competência" value={amount(b.undatedCents)}/>
          <Pair label="Meses consultados desde jan/2026" value={b.periods+" de "+b.expected}/>
        </dl>
        {partial && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-900">Prévia parcial. {source.excludedAccount?"Há lançamento profissional fora da unidade. ":""}{b.periods<b.expected?"A carga do histórico ainda está incompleta. ":""}{b.undatedCents>0?"Confira as despesas sem competência. Elas ficaram fora do cálculo.":""}</p>}
        {revenueNotice(b) && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-900">{revenueNotice(b)}</p>}
        {b.revenueSource && <p className={muted}>O automático soma o valor com desconto dos procedimentos marcados como executados no Clinicorp, pela data de execução. Serviços sem baixa ficam de fora. As entradas de caixa seguem a data do recebimento.</p>}
      </section>
    </div>
  </div>;
}

const numberText = (value:number|null) => value===null?"":(value/100).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});

function EditBasis({unit,month,beta,refresh,basis}:Props&{basis:Basis}) {
  const [open,setOpen]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [revenue,setRevenue]=useState(numberText(manualRevenue(basis)));
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const form=new FormData(event.currentTarget);
    const field=(name:string)=>String(form.get(name)??"").trim();
    setBusy(true);
    try {
      const extra=readCents(field("extra"))??0;
      const excluded=readCents(field("excluded"))??0;
      const note=field("note");
      if(excluded>basis.expenseCents)throw new Error("As exclusões ultrapassam o total das despesas da competência.");
      if((extra||excluded)&&!note)throw new Error("Descreva o motivo dos ajustes.");
      const {data,error:failure}=await getSupabaseBrowserClient().rpc("set_month_basis",{
        p_unit_code:unit.code,p_month:month,p_revision:basis.revision,
        p_opening:readCents(field("opening"),true),p_revenue:readCents(revenue),
        p_extra:extra,p_excluded:excluded,p_note:note||null,
      });
      if(failure?.code==="40001")throw new Error("A base foi alterada em outra sessão. Feche e atualize antes de continuar.");
      if(failure||data!==true)throw new Error("A revisão não foi confirmada. Atualize a página e confira o mês e suas permissões.");
      toast.success(beta?"Simulação atualizada.":"Base do mês atualizada.");
      setOpen(false);
      refresh();
    } catch(err) {
      setError(err instanceof Error?err.message:"Falha ao salvar. Tente novamente.");
    } finally {setBusy(false);}
  }
  return <Dialog open={open} onOpenChange={next=>{
    if(busy)return;
    setRevenue(numberText(manualRevenue(basis)));setError("");setOpen(next);
  }}>
    <DialogTrigger asChild><Button className="rounded-xl bg-[#17583f] text-white hover:bg-[#103c32]"><PencilLine />Conferir base do mês</Button></DialogTrigger>
    <DialogContent className="max-h-[92svh] overflow-y-auto rounded-[22px] sm:max-w-xl">
      <DialogHeader>
        <DialogTitle className={heading}>{beta?"Simulação · ":""}{unit.name} · {periodName(month)}</DialogTitle>
        <DialogDescription>Estes dados complementam a apuração do LYVRA. Nenhuma alteração será enviada ao Clinicorp.</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} className="grid min-w-0 gap-4 text-[14px]">
        <label className="grid gap-1 font-medium">Saldo inicial do caixa (R$)
          <input name="opening" className={input} defaultValue={numberText(basis.openingCents)} placeholder="Opcional" />
        </label>
        <div className="grid gap-2">
          <div className="rounded-xl bg-[#edf6f0] p-3">
            <p className="font-semibold text-[#17583f]">Automático pelo Clinicorp · {amount(basis.automaticRevenueCents??null)}</p>
            <p className={muted}>{revenueNotice(basis)||"Serviços marcados como executados, com descontos. O valor acompanha as atualizações do Clinicorp."}</p>
          </div>
          <label className="grid gap-1 font-medium">Receita reconhecida no mês (R$) · ajuste opcional
            <input className={input} inputMode="decimal" value={revenue} onChange={e=>setRevenue(e.target.value)} placeholder="Em branco usa o automático" />
          </label>
          <p className={muted}>Preencha apenas para substituir o total deste mês. Zero também substitui o valor. Para voltar ao automático, deixe em branco e salve.</p>
          {revenue.trim() && <button className="w-fit text-left font-medium text-[#146446] underline underline-offset-4" type="button" onClick={()=>setRevenue("")}>
            Voltar ao automático
          </button>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 font-medium">Custos adicionais (R$)
            <input name="extra" className={input} inputMode="decimal" defaultValue={numberText(basis.extraCostsCents)} />
          </label>
          <label className="grid gap-1 font-medium">Excluir das despesas (R$)
            <input name="excluded" className={input} inputMode="decimal" defaultValue={numberText(basis.excludedCents)} />
          </label>
        </div>
        <p className={muted}>Inclua apenas custos que faltam, como taxas ou impostos. Exclua saídas que não são despesas do período, como retiradas dos sócios. Esses ajustes não alteram o caixa.</p>
        <label className="grid gap-1 font-medium">Justificativa dos ajustes
          <textarea className={input} name="note" maxLength={400} defaultValue={basis.note??""} placeholder="Sem dados de pacientes" />
        </label>
        {error && <p role="alert" className="text-red-800">{error}</p>}
        <DialogFooter><Button variant="outline" type="button" disabled={busy} onClick={()=>setOpen(false)}>Cancelar</Button>
          <Button disabled={busy} type="submit">{busy?"Salvando…":"Salvar base"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
