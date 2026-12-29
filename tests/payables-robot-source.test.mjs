import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import {BillReportError,parseRobotBatch,parseRobotReport} from "../lib/payables-robot-source.ts";

const today="2026-12-28";
const header=["Unidade","ID da parcela","Fornecedor","Categoria","Vencimento","Saldo em aberto",
  "Tipo de custo","Juros","Multa","Situação"];
const open=["Sorocaba","AB-01","Fornecedor fictício","Material","31/12/2026",19.25,"Variável",1,0,"Em aberto"];
const paid=["Sorocaba","0009","Fornecedor fictício","","2026-12-20",0,"","","","Pago"];
function xlsx(rows,change=()=>{}){
  const book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(book,sheet,"Posição");
  change(book,sheet);
  return new File([XLSX.write(book,{bookType:"xlsx",type:"buffer",compression:true})],"contas.xlsx");
}
const reject=(file,pattern)=>assert.rejects(parseRobotBatch(file,today),error=>{
  assert.ok(error instanceof BillReportError);
  assert.match(error.message,pattern);
  assert.doesNotMatch(error.message,/fictício|AB-01|0009|dado-reservado/i);
  return true;
});

test("preserva IDs, centavos e parcelas distintas, separando somente baixas explícitas",async()=>{
  const file=xlsx([
    header.with(5,"Saldo em aberto (R$)"),open,
    open.with(1,"AB-02").with(5,"R$ 19,25").with(9,"Parcialmente paga"),
    paid,paid.with(1,10).with(9,"Cancelada"),paid.with(1,11).with(9,"Liquidado"),
  ]);
  const bill={id:"AB-01",supplier:"Fornecedor fictício",category:"Material",due:"2026-12-31",
    cents:1925,kind:"variable",interestCents:100,penaltyCents:0};
  const items=[bill,{...bill,id:"AB-02"}];
  const closure={id:"0009",supplier:"Fornecedor fictício",due:"2026-12-20",status:"paid"};
  assert.deepEqual(await parseRobotBatch(file,today),{items,closed:[
    closure,{...closure,id:"10",status:"cancelled"},{...closure,id:"11"},
  ]});
  assert.deepEqual(await parseRobotReport(file,today),items);
  assert.deepEqual(await parseRobotBatch(xlsx([header.with(1,"ID do título"),open]),today),
    {items:[bill],closed:[]});
});

test("bloqueia o layout de tela e não usa Valor nem Saldo genérico para estimar o que falta",async()=>{
  await reject(xlsx([["Competência","Vencimento","Conta","Valor","Forma Pagamento","Tipo",
    "Classificação","Fornecedor","Categoria","Observações"],
    ["12/2026","2026-12-31","Conta",250,"PIX","Despesa","Material","Fornecedor fictício","",""]]),
    /Saldo em aberto.*Valor/);
  for(const label of ["Valor","Saldo","Valor a pagar","Valor em aberto","Saldo restante"]){
    await reject(xlsx([header.with(5,label),open]),/Saldo em aberto/);
  }
  const [item]=await parseRobotReport(xlsx([[...header,"Valor","Forma Pagamento"],[...open,999,"PIX"]]),today);
  assert.equal(item.cents,1925);
});

test("exige os campos de identificação na primeira linha e em todas as parcelas, inclusive as pagas",async()=>{
  for(const [col,pattern] of [[0,/unidade/],[1,/ID/],[2,/Fornecedor/],[4,/Vencimento/],[5,/Saldo em aberto/],[9,/situação/]]){
    await reject(xlsx([header.with(col,"Outra coluna"),open]),pattern);
    for(const row of [open.with(1,"XY-02"),paid]){
      await reject(xlsx([header,open,row.with(col,"")]),/Linha 3/);
    }
  }
  await reject(xlsx([header.with(1,"Referência"),open]),/ID/);
  await reject(xlsx([header,open,paid.with(0,"Salto de Pirapora")]),/unidade/);
  await reject(xlsx([header,open.with(0,"Salto")]),/unidade/);
  await reject(xlsx([header,open.with(0,"Sorocaba?")]),/unidade/);
  await reject(xlsx([header,open,paid.with(4,"31/02/2026")]),/vencimento/);
  await reject(xlsx([header,open,paid.with(9,"dado-reservado")]),/situação/);
  await reject(xlsx([header,open,paid.with(9,"Pago?")]),/situação/);
});

test("recusa ID repetido entre abertas, entre baixas ou cruzando os dois grupos",async()=>{
  for(const first of [open,paid]){
    for(const second of [open,paid]){
      await reject(xlsx([header,first,second.with(1," "+first[1].toLowerCase()+" ")]),/duplicidade/);
    }
  }
});

test("mantém a posição anterior quando o relatório é vazio, contraditório ou contém pagamentos ambíguos",async()=>{
  await reject(xlsx([header]),/Nenhuma conta/);
  await reject(xlsx([header,paid]),/posição atual será mantida/);
  await reject(xlsx([header,open.with(5,0)]),/positivo/);
  await reject(xlsx([header,open,paid.with(5,1)]),/zero/);
  for(const ambiguous of ["Baixada","Recusado","Excluída"])
    await reject(xlsx([header,open,paid.with(9,ambiguous)]),/pagamento ou cancelamento/);
  for(const label of ["Pagamento","Data de pagamento","Pago em","Valor pago (R$)","Data da baixa"]){
    await reject(xlsx([[...header,label],[...open,"dado-reservado"]]),/pagamento/);
    const batch=await parseRobotBatch(xlsx([[...header,label],open,[...paid,"2026-12-27"]]),today);
    assert.equal(batch.items.length,1);
  }
});

test("exige XLSX simples, sem fórmulas, e oculta erros de leitura externos",async()=>{
  await reject(new File(["dado-reservado"],"contas.csv"),/XLSX/);
  await reject(new File(["dado-reservado"],"contas.xlsx"),/XLSX/);
  await reject(xlsx([header,open],(_,s)=>{s.F2.f="SUM(1,2)";}),/XLSX simples/);
  await reject(xlsx([header,open],book=>XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([paid]),"Outra")),/única aba/);
  const file=xlsx([header,open]);
  file.arrayBuffer=async()=>{throw new Error("dado-reservado");};
  await reject(file,/Não foi possível ler o XLSX/);
});

test("o piloto de Salto confere a unidade inclusive nos títulos pagos",async()=>{
  const branch = "salto_de_pirapora";
  const row = open.with(0,"Salto de Pirapora");
  const closed = paid.with(0,"CASAL ODONTO - Salto de Pirapora");
  const data = await parseRobotBatch(xlsx([header,row,closed]),today,branch);
  assert.equal(data.items[0].cents,1925);
  assert.equal(data.closed[0].id,"0009");
  await reject(xlsx([header,row,closed]),/unidade/i);
  for (const mixed of [[row,paid],[open,closed],[row.with(0,"Salto?"),closed],[row.with(0,"Salto Grande"),closed]]) {
    await assert.rejects(parseRobotBatch(xlsx([header,...mixed]),today,branch),/unidade/i);
  }
});
