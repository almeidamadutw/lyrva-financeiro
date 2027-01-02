import type { WorkSheet } from "xlsx";
import { z } from "zod";
import { BillReportError, checkBill, validateArchive } from "./payables-import.ts";

export type ClinicorpReports = { all:Uint8Array; paid:Uint8Array|null; open:Uint8Array };
export type ClinicorpPosition = {
  items:Array<{ account:string; supplier:string|null; category:string; due:string; cents:number;
    kind:"fixed"|"variable"|"unknown" }>;
  openCents:number; paidCents:number; totalCents:number; paidCount:number; missingSuppliers:number;
};

const names = ["Contas a Pagar","Total por categoria"];
const detail = ["Competência","Vencimento","Conta","Valor","Forma Pagamento","Tipo","Classificação",
  "Fornecedor","CPF/CNPJ Fornecedor","Categoria","Pagamento","Observações"];
const summary = ["Categoria","Valor","% do total"];
const invalid = "Confira as duas abas e os cabeçalhos do relatório de contas a pagar do Clinicorp.";
const totals = "Os totais das contas e das categorias não conferem.";
const mismatch = "As contas pagas e em aberto não correspondem ao relatório completo.";
const date = z.string().date();
const text = (v:unknown) => String(v ?? "").trim().normalize("NFC");
type Row = (string|number)[];

function label(value:unknown) {
  const result = text(value);
  checkBill(!/[\p{Cc}\p{Cf}]/u.test(String(value ?? "")) && Array.from(result).length <= 120,
    "Confira a descrição, o fornecedor e a categoria. Use até 120 caracteres sem controles.");
  return result;
}

function cents(value:unknown) {
  const message = "Confira os valores em reais e os centavos do relatório.";
  checkBill(typeof value === "number",message);
  const result = Math.round(value * 100);
  checkBill(Number.isSafeInteger(result) && result >= 0 && Math.abs(value * 100 - result) < 0.00005,message);
  return result;
}

function day(value:unknown) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text(value));
  const iso = match ? match[3] + "-" + match[2] + "-" + match[1] : "";
  checkBill(date.safeParse(iso).success,"Confira as datas de vencimento e pagamento no formato DD/MM/AAAA.");
  return iso;
}

// Walk actual cells instead of trusting a workbook's declared range.
function rows(sheet:WorkSheet,header:string[],decode:(key:string) => {r:number;c:number}) {
  const table = new Map<number,Row>();
  for (const key of Object.keys(sheet)) {
    if (key.startsWith("!")) continue;
    const cell = sheet[key];
    checkBill(!cell.f && !cell.F && !cell.l && cell.t !== "e",invalid);
    if (cell.t === "z" || cell.v == null || cell.v === "") continue;
    const { r,c } = decode(key);
    checkBill(r >= 0 && r < 1048576 && c >= 0 && c < header.length,invalid);
    checkBill(typeof cell.v === "string" || typeof cell.v === "number",invalid);
    if (c === (header === detail ? 3 : 1))
      checkBill(!String(cell.z ?? "").includes("%"),"Use valores monetários no lugar de percentuais.");
    const row = table.get(r) ?? [];
    row[c] = cell.v;
    table.set(r,row);
    checkBill(table.size <= 1002,"O relatório ultrapassa 1.000 linhas de dados.");
  }
  checkBill(table.size >= 2 && header.every((label,i) => label === text(table.get(0)?.[i])),invalid);
  const body = [...table].sort(([a],[b]) => a-b).slice(1).map(([,row]) => row);
  const footer = body.pop()!;
  return { body, footer };
}

async function workbook(input:Uint8Array, stage:(step:string)=>void) {
  checkBill(input instanceof Uint8Array && input.byteLength > 0 && input.byteLength <= 2 * 1024 * 1024,
    "Relatório vazio ou acima de 2 MB.");
  const bytes = new Uint8Array(input).buffer;
  stage("archive");
  await validateArchive(bytes,2);
  const XLSX = await import("xlsx");
  stage("workbook");
  const book = XLSX.read(bytes,{ type:"array", cellFormula:true, cellNF:true, cellHTML:false, cellText:false });
  checkBill(book.SheetNames.length === 2 && names.every((name,i) =>
    book.SheetNames[i] === name && !book.Workbook?.Sheets?.[i]?.Hidden && book.Sheets[name]),invalid);
  stage("details");
  const {body,footer} = rows(book.Sheets[names[0]],detail,XLSX.utils.decode_cell);
  stage("summary");
  const categories = rows(book.Sheets[names[1]],summary,XLSX.utils.decode_cell);
  stage("footer");
  checkBill(footer.every((v,i) => i === 3 || !text(v)),totals);
  const total = cents(footer[3]);
  stage("category_total");
  checkBill(cents(categories.footer[1]) === total,totals);
  stage("percentage");
  checkBill(categories.footer[2] === 1,totals);
  return { body, total, categories:categories.body };
}

export async function parseClinicorpPosition(reports:ClinicorpReports,today:string):Promise<ClinicorpPosition> {
  checkBill(date.safeParse(today).success,"Data de consulta inválida.");
  const month = today.slice(0,7);
  const items:ClinicorpPosition["items"] = [];
  // The export has no immutable ID. Count occurrences across all twelve fields
  // only while validating this batch. Never persist or emit the comparison keys.
  const remaining = new Map<string,number>();
  let current:keyof ClinicorpReports="all", step="input";
  // Fixed field tags only. Never copy a cell, filename or raw exception.
  const stage = (field:string) => { step=field; };
  async function read(view:keyof ClinicorpReports) {
    current=view;
    stage("input");
    const file = reports[view];
    checkBill(file != null,invalid);
    const { body,total,categories } = await workbook(file,stage);
    const byCategory = new Map<string,number>();
    let sum = 0;
    for (const row of body) {
      stage("account");
      const account = label(row[2]);
      checkBill(account,"O relatório contém uma conta sem descrição.");
      stage("supplier");
      const supplier = label(row[7]) || null;
      stage("category");
      const category = label(row[9]) || "Sem categoria";
      stage("amount");
      const value = cents(row[3]);
      checkBill(value <= 99999999999 && (value !== 0 || row[3] === 0),"Confira o valor de cada conta em centavos.");
      sum += value;
      byCategory.set(category,(byCategory.get(category) ?? 0) + value);
      stage("due");
      const due = day(row[1]);
      stage("payment_date");
      const paid = text(row[10]) ? day(row[10]) : null;
      stage("payment_month");
      if (view === "paid") checkBill(paid?.slice(0,7) === month,"Confira o mês dos pagamentos das contas pagas.");
      if (view === "open") {
        stage("due_month");
        checkBill(!paid && due.slice(0,7) === month,"Confira as contas em aberto e os vencimentos do mês.");
        const kind = text(row[5]);
        items.push({account,supplier,category,due,cents:value,
          kind:kind === "Custo Fixo" ? "fixed" : kind === "Custo Variável" ? "variable" : "unknown"});
      }
      stage("occurrence");
      const key = JSON.stringify(detail.map((_,i) => i === 3 ? value : row[i] ?? null));
      const count = (remaining.get(key) ?? 0) + (view === "all" ? 1 : -1);
      checkBill(count >= 0,mismatch);
      if (count) remaining.set(key,count);
      else remaining.delete(key);
    }
    stage("sum");
    checkBill(Number.isSafeInteger(sum) && sum === total,totals);
    for (const row of categories) {
      stage("category_name");
      const category = label(row[0]) || "Sem categoria";
      stage("category_sum");
      checkBill(byCategory.get(category) === cents(row[1]),totals);
      byCategory.delete(category);
    }
    stage("category_missing");
    checkBill(!byCategory.size,totals);
    return {total,count:body.length};
  }
  try {
    const all = await read("all");
    // null is reserved for a paid view without an export. The multiset
    // below still has to match exactly, including duplicate and zero rows.
    const paid = reports.paid === null ? {total:0,count:0} : await read("paid");
    const open = await read("open");
    stage("empty");
    checkBill(items.length,"Nenhuma conta em aberto foi encontrada. A posição atual será mantida.");
    checkBill(open.total > 0,"Confira o saldo das contas em aberto em centavos.");
    stage("balance");
    checkBill(!remaining.size && paid.total + open.total === all.total,mismatch);
    return {items,openCents:open.total,paidCents:paid.total,totalCents:all.total,
      paidCount:paid.count,missingSuppliers:items.filter(row => !row.supplier).length};
  } catch (error) {
    const safe = error instanceof BillReportError ? error : new BillReportError("Não foi possível ler os relatórios XLSX do Clinicorp.");
    Object.defineProperty(safe,"validationStage",{value:current+"_"+step});
    throw safe;
  }
}
