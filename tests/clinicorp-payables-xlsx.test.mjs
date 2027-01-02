import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { parseClinicorpPosition } from "../lib/clinicorp-payables-xlsx.ts";
import { sorocabaPosition, saltoPosition } from "../lib/sorocaba-position.ts";
import { BillReportError, readOpenBills } from "../lib/payables-import.ts";

const today = "2026-12-28";
const header = ["Competência","Vencimento","Conta","Valor","Forma Pagamento","Tipo","Classificação",
  "Fornecedor","CPF/CNPJ Fornecedor","Categoria","Pagamento","Observações"];
const paid = ["11/2026","25/11/2026","Assinatura fictícia",95.03,"PIX","Custo Fixo","Administrativa",
  "Fornecedor Beta","documento-reservado","Serviços","05/12/2026","observação-reservada"];
const open = ["","31/12/2026","Insumos Beta",62.16,"Boleto","Custo Variável","Clínica",
  "Loja Beta","documento-reservado","Material","","observação-reservada"];
const other = ["12/2026","04/12/2026","Aluguel Beta",60.23,"PIX","Custo Fixo","Administrativa",
  "","","Aluguel","",""];

function file(rows,edit = () => {}) {
  const book = XLSX.utils.book_new();
  const total = rows.reduce((sum,row) => sum + Number(row[3]),0);
  const categories = new Map();
  for (const row of rows) categories.set(row[9],(categories.get(row[9]) ?? 0) + Number(row[3]));
  const details = XLSX.utils.aoa_to_sheet([header,...rows,[null,null,null,total]]);
  const summary = XLSX.utils.aoa_to_sheet([["Categoria","Valor","% do total"],
    ...Array.from(categories,([name,value]) => [name,value,value/total]),["Total",total,1]]);
  XLSX.utils.book_append_sheet(book,details,"Contas a Pagar");
  XLSX.utils.book_append_sheet(book,summary,"Total por categoria");
  edit(details,summary,book);
  return XLSX.write(book,{type:"buffer",bookType:"xlsx",compression:true});
}
const batch = (p = [paid],o = [open,other],a = [...o,...p]) => ({ all:file(a),paid:file(p),open:file(o) });
const parse = (reports,date = today) => parseClinicorpPosition(reports,date);
async function reject(reports,pattern) {
  await assert.rejects(parse(reports),error => {
    assert.ok(error instanceof BillReportError);
    assert.match(error.message,pattern);
    assert.doesNotMatch(error.message,/Beta|fictícia|reservad|95[.,]03|PIX/i);
    return true;
  });
}

test("reconcilia centavos nas duas abas e só devolve a posição em aberto, sem documentos ou notas",async () => {
  const reports = batch();
  reports.all = file([paid,other,open],(d,s) => {
    d.D5.v = 217.42000000000002;
    s.C5.z = "0.00%";
  });
  const result = await parse(reports);
  assert.deepEqual(result,{
    items:[
      {account:"Insumos Beta",supplier:"Loja Beta",category:"Material",due:"2026-12-31",cents:6216,kind:"variable"},
      {account:"Aluguel Beta",supplier:null,category:"Aluguel",due:"2026-12-04",cents:6023,kind:"fixed"},
    ],
    openCents:12239,paidCents:9503,totalCents:21742,paidCount:1,missingSuppliers:1,
  });
  assert.doesNotMatch(JSON.stringify(result),/reservad|PIX|Assinatura|documento|observação|Boleto/i);
  const manual = new File([reports.all],"contas.xlsx");
  await assert.rejects(readOpenBills(manual,"sorocaba",today),/única aba/);
});

test("preserva repetições e exige cada ocorrência exata, mesmo que os totais continuem iguais",async () => {
  const distinct = open.with(2,"Segunda compra");
  const list = [open,distinct,open];
  const result = await parse(batch([paid],list,[open,open,paid,distinct]));
  assert.deepEqual(result.items.map(row => row.account),["Insumos Beta","Segunda compra","Insumos Beta"]);
  assert.equal(result.openCents,18648);
  await reject(batch([paid],list,[open,paid,distinct,distinct]),/não correspondem/);
  await reject(batch([paid],list,[open,paid,distinct,open,other]),/não correspondem/);
  for (const col of [0,2,4,5,6,7,8,9,11]) {
    await reject(batch([paid],[open],[paid,open.with(col,"dado-reservado")]),/não correspondem/);
  }
  await reject(batch([paid],[open],[paid.with(10,"06/12/2026"),open]),/não correspondem/);
});

test("pagas usam a data do pagamento e abertas usam o vencimento do mês, sem presumir baixa",async () => {
  for (const value of ["","30/11/2026","01/01/2027"]) {
    await reject(batch([paid.with(10,value)]),/mês dos pagamentos/);
  }
  for (const row of [open.with(10,"01/12/2026"),open.with(1,"30/11/2026"),open.with(1,"01/01/2027")]) {
    await reject(batch([paid],[row]),/vencimentos do mês/);
  }
  await reject(batch([paid],[]),/Nenhuma conta em aberto/);
  const result = await parse(batch([],[open.with(5,"")]));
  assert.equal(result.items[0].kind,"unknown");
  assert.equal(result.paidCount,0);
  assert.equal(result.paidCents,0);
  await assert.rejects(parse(batch(),"2026-02-29"),/Data de consulta inválida/);
});

test("recusa campos ausentes, datas inválidas e valores que não representam centavos",async () => {
  await reject(batch([paid],[open.with(2," ")]),/descrição/);
  for (const value of ["","2026-12-31","31/11/2026","32/12/2026"]) {
    await reject(batch([paid],[open.with(1,value)]),/datas/);
  }
  await reject(batch([paid.with(10,"32/12/2026")]),/datas/);
  for (const value of ["62.16",62.161,-62.16,null,1_000_000_000]) {
    await reject(batch([paid],[open.with(3,value)]),/centavos/);
  }
  const max = await parse(batch([paid],[open.with(3,999_999_999.99)]));
  assert.equal(max.openCents,99_999_999_999);
});

test("limita os textos da posição e bloqueia controles mesmo no cadastro de fornecedor",async () => {
  for (const col of [2,7,9]) {
    for (const value of ["A".repeat(121),"teste\nreservado","teste\u200Breservado","\t"]) {
      await reject(batch([paid],[open.with(col,value)]),/120 caracteres/);
    }
  }
  const valid = await parse(batch([paid],[open.with(7,"A".repeat(120))]));
  assert.equal(valid.items[0].supplier.length,120);
});

test("rejeita divergência entre categorias mesmo com o mesmo total geral",async () => {
  for (const change of [
    (d,s) => { s.B2.v += 0.01; s.B3.v -= 0.01; },
    (d,s) => { s.A2.v = s.A3.v; },
    (d,s) => { s.A2.v = "outra categoria"; },
    (d,s) => { delete s.A2; delete s.B2; delete s.C2; },
  ]) await reject({...batch(),open:file([open,other],change)},/totais/);
});

test("confere o total das contas, o total da segunda aba e a proporção final em cada arquivo",async () => {
  for (const change of [
    d => { d.D3.v += 0.01; },
    (d,s) => { s.B3.v -= 0.01; },
    (d,s) => { d.D3.v += 0.01; s.B3.v += 0.01; },
    (d,s) => { s.C3.v = 0.99; },
    d => { d.D2.z = "0%"; },
    d => { d.C3 = {t:"s",v:"conta-reservada"}; },
  ]) {
    const reports = batch([paid],[open]);
    reports.open = file([open],change);
    await reject(reports,/totais|percentuais/);
  }
});

test("exige os cabeçalhos exatos, evita conteúdo ativo e recusa arquivos suspeitos sem revelar dados",async () => {
  for (const change of [
    d => { d.I1.v = "Documento"; },
    (d,s) => { s.C1.v = "Percentual"; },
    (d,s,book) => { book.SheetNames[1] = "Resumo"; book.Sheets.Resumo = s; },
    (d,s,book) => { XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([["dado-reservado"]]),"Outra"); },
    (d,s,book) => { XLSX.utils.book_set_sheet_visibility(book,1,1); },
    d => { d.D2.f = "SUM(1,2)"; },
    (d,s) => { s.B3.f = "SUM(B2)"; },
    d => { d.L2.l = {Target:"https://example.invalid/reservado"}; },
  ]) await reject({...batch(),paid:file([paid],change)},/abas|XLSX/);
  for (const all of [new Uint8Array(),new Uint8Array(2*1024*1024+1),new TextEncoder().encode("dado-reservado")]) {
    await reject({...batch(),all},/2 MB|XLSX/);
  }
});

test("sem exportação de Pago exige equivalência completa, incluindo multiplicidade e dados de cada linha",async () => {
  const empty = (o,a) => ({paid:null,open:file(o),all:file(a)});
  const result = await parse(empty([open,other,open],[open,open,other]));
  assert.equal(result.paidCount,0);
  assert.equal(result.items.length,3);
  assert.equal(result.openCents,result.totalCents);
  await reject(empty([open],[paid,open]),/não correspondem/);
  await reject(empty([open],[open.with(7,"Outro fornecedor")]),/não correspondem/);
  await reject(empty([open],[open,open]),/não correspondem/);
  await reject(empty([open],[open.with(10,"01/12/2026")]),/não correspondem/);
  await assert.rejects(parse({...batch([]),paid:undefined}));
});

test("diagnóstico da validação identifica só a etapa e a visão, sem células ou nomes",async()=>{
  await assert.rejects(parse(batch([], [open.with(7,"SIGILO\nPRIVADO")])),e=>{
    assert.equal(e.validationStage,"all_supplier");
    assert.equal(Object.keys(e).includes("validationStage"),false);
    assert.doesNotMatch(JSON.stringify(e)+e.message,/SIGILO|PRIVADO/);
    return true;
  });
  await assert.rejects(parse({...batch(),paid:null}),e=>e.validationStage==="open_balance");
});

test("valor zero continua na lista de conferência, com saldo positivo e equivalência integral",async()=>{
  const zero = open.with(3,0);
  const parsed = await parse({...batch([],[other,zero,zero]),paid:null});
  assert.equal(parsed.openCents,6023);
  assert.equal(parsed.totalCents,6023);
  assert.equal(parsed.items.length,3);
  assert.equal(parsed.items.filter(i=>i.cents===0).length,2);
  assert.equal(parsed.paidCount,0);
  await assert.rejects(parse(batch([paid],[zero])));
  await assert.rejects(parse(batch([],[zero,other],[other])));
  await assert.rejects(parse(batch([],[zero.with(3,"0"),other])));
  await assert.rejects(parse(batch([],[zero.with(3,-0.00000001),other])));
  const period="2026-12-01", capturedAt="2026-12-28T14:00:00Z";
  const report={...parsed,period,capturedAt};
  for (const [schema,unit] of [[sorocabaPosition,"sorocaba"],[saltoPosition,"salto_de_pirapora"]]) {
    const position={unit,period,today,enabled:true,latest:"success",requestedAt:null,completedAt:null,lastSuccess:capturedAt,nextTry:null,report};
    assert.ok(schema.safeParse(position).success);
    assert.ok(!schema.safeParse({...position,report:{...report,openCents:0,totalCents:0,items:report.items.slice(1),missingSuppliers:0}}).success);
    assert.ok(!schema.safeParse({...position,report:{...report,openCents:6024,totalCents:6024}}).success);
  }
});
