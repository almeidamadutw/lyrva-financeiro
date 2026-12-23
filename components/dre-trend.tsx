"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { Metric } from "@/lib/monthly-dre";
import { currency, periodName } from "@/lib/monthly-closing";

type Point = { month: string; value: number | null; partial: boolean };
type Props = {
  series: { code: string; name: string; color: string; points: Point[] }[];
  metric: Metric;
  onMonth: (month: string) => void;
};

const stripe = "repeating-linear-gradient(135deg,transparent 0 4px,#ffffff85 4px 6px)";
const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumSignificantDigits: 3 });
const compactMoney = new Intl.NumberFormat("pt-BR", {
  style: "currency", currency: "BRL", notation: "compact", maximumSignificantDigits: 3,
});
const missing = "inline-block size-3 rounded-[4px] border border-dashed border-[#66786f] bg-white";
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const monthNames = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

// Keep a shared zero baseline even when the whole interval is in deficit.
function axis(values: number[], margin: boolean) {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  if (min === max) return { ticks: [0], y: () => 50 };
  const target = (max - min) / 4;
  const power = 10 ** Math.floor(Math.log10(target));
  const interval = ([1, 2, 2.5, 5, 10].find(n => n * power >= target) ?? 10) * power;
  const step = margin ? interval : Math.ceil(interval);
  const low = Math.floor(min / step);
  const high = Math.ceil(max / step);
  const ticks = Array.from({ length: high - low + 1 }, (_, i) => (high - i) * step);
  return { ticks, y: (value: number) => 100 * (high - value / step) / (high - low) };
}

export function DreTrend({ series, metric, onMonth }: Props) {
  const [selection, select] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const months = series[0]?.points.map(p => p.month) ?? [];
  const last = months.at(-1);
  const index = months.includes(selection) ? months.indexOf(selection) : months.length - 1;
  const margin = metric === "margin";
  const points = series.flatMap(unit => unit.points);
  const values = points.flatMap(point => point.value === null ? [] : [point.value]);
  const { ticks, y } = axis(values, margin);
  const zero = y(0);
  const active = series.map(unit => unit.points[index]);
  const format = (value: number | null) => value === null ? "Sem dado" :
    margin ? decimal.format(value) + "%" : currency(value);
  const difference = active.length === 2 && active[0]?.value != null && active[1]?.value != null
    ? Math.abs(active[0].value - active[1].value) : null;
  const crossYear = last?.slice(0, 4) !== months[0]?.slice(0, 4);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    // Keep the selected month visible when rotating a phone or opening the sidebar.
    const reveal = () => {
      const target = element.querySelector<HTMLElement>("button[aria-pressed=true]");
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      if (rect.right > box.right) element.scrollLeft += rect.right - box.right;
      else if (rect.left < box.left) element.scrollLeft += rect.left - box.left;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(element);
    return () => observer.disconnect();
  }, [last, months.length, values.length]);

  if (!last || !values.length) return (
    <p className="mt-4 rounded-xl bg-[#f4f7f4] p-5 text-sm leading-relaxed text-[#526b60]" role="status">
      {margin ? "Sem margem calculável no período. Confira o resultado e a receita reconhecida de cada mês."
        : metric === "profit" ? "Sem resultado disponível no período. Confira as receitas e as pendências do fechamento."
        : "Sem dados disponíveis para este período e filtro."}
    </p>
  );

  return <div className="mt-4 min-w-0 text-[#18382d]">
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
      {series.map(unit => <span key={unit.code} className="inline-flex items-center gap-2 font-medium">
        <span aria-hidden className="size-3 rounded-[4px]" style={{ backgroundColor: unit.color }} />{unit.name}
      </span>)}
      {points.some(p => p.partial && p.value !== null) && <span className="inline-flex items-center gap-2">
        <span aria-hidden className="size-3 rounded-[4px] bg-[#6d8177]" style={{ backgroundImage: stripe }} />Parcial
      </span>}
      {points.some(p => p.value === null) && <span className="inline-flex items-center gap-2">
        <span aria-hidden className={missing} />Sem dado
      </span>}
    </div>
    <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-2 text-[12px] tabular-nums">
      <div aria-hidden className="relative mt-4 h-52 text-right text-[#536b60]">
        {ticks.map(value => <div key={value} className="relative h-0 -translate-y-[0.75em] whitespace-nowrap"
          style={{ top: y(value) + "%" }}>
          {margin ? compact.format(value) + "%" : compactMoney.format(value / 100)}
        </div>)}
      </div>
      <div ref={viewport} className="min-w-0 overflow-x-auto" role="group" aria-label="Selecione um mês para comparar">
        <div className="relative flex pt-4 pb-2" style={{ minWidth: months.length * 40 }}>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-4 h-52">
            {ticks.map(value => <span key={value} className={"absolute inset-x-0 border-t " +
              (value === 0 ? "border-[#91ab9c]" : "border-dashed border-[#dce7e0]")} style={{ top: y(value) + "%" }} />)}
          </div>
          {months.map((month, i) => <button key={month} type="button" aria-pressed={index === i}
            className="relative min-w-0 flex-1 cursor-pointer rounded-lg hover:bg-[#143c3108] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#126346] aria-pressed:bg-[#16825c0f]"
            aria-label={[periodName(month), ...series.map(({ name, points }) => name + " " + format(points[i].value) +
              (points[i].partial && points[i].value !== null ? " parcial" : ""))].join(", ")}
            onPointerEnter={event => { if (event.pointerType === "mouse") select(month); }}
            onFocus={() => select(month)} onClick={() => select(month)}
            onKeyDown={event => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              event.preventDefault();
              const neighbor = event.key === "ArrowRight" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
              if (neighbor instanceof HTMLButtonElement) neighbor.focus();
            }}>
            <span aria-hidden className="flex h-52 justify-center gap-[5%]">
              {series.map(({ code, points, color }) => {
                const { value, partial } = points[i];
                return <span key={code} className="relative h-full w-[31%] max-w-7">
                  {value === null ? <span className={missing + " absolute left-1/2 -translate-x-1/2 -translate-y-1/2"} style={{ top: zero + "%" }} />
                    : <span className={"absolute inset-x-0 " + (value < 0 ? "rounded-b-[4px]" : "rounded-t-[4px]")}
                      style={{ top: Math.min(y(value), zero) + "%", height: Math.abs(y(value) - zero) + "%", minHeight: 2,
                        backgroundColor: color, backgroundImage: partial ? stripe : undefined }} />}
                </span>;
              })}
            </span>
            <span aria-hidden className={"mt-3 block pb-1 " + (index === i ? "font-semibold text-[#143c31]" : "text-[#52695e]")}>
              {monthNames[Number(month.slice(5, 7)) - 1]}{crossYear && <span className="block text-[10px]">{month.slice(0, 4)}</span>}
            </span>
          </button>)}
        </div>
      </div>
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-[#f1f6f2] px-4 py-3 text-[13px]">
      <div aria-live="polite" aria-atomic className="flex flex-wrap items-center gap-x-6 gap-y-2 tabular-nums">
        <strong className="first-letter:uppercase">{periodName(months[index])}</strong>
        {series.map(({ code, name, color }, i) => <div key={code} className="grid gap-0.5">
          <span className="flex items-center gap-1.5 text-[#50675c]">
            <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: color }} />{name}
          </span>
          <strong>{format(active[i].value)}{active[i].partial && active[i].value !== null && " · parcial"}</strong>
        </div>)}
        {difference !== null && <div className="grid gap-0.5">
          <span className="text-[#50675c]">Diferença{active.some(p => p.partial) && " parcial"}</span>
          <strong>{margin ? decimal.format(difference) + " p.p." : currency(difference)}</strong>
        </div>}
      </div>
      {months[index] !== last && <button type="button" className="inline-flex min-h-9 items-center gap-1 font-medium text-[#116247] underline underline-offset-4"
        onClick={() => onMonth(months[index])}>Ver este mês <ArrowUpRight className="size-4" /></button>}
    </div>
  </div>;
}
