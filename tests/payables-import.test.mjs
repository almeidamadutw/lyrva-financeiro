import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { downloadOpenBillsTemplate, readOpenBills } from "../lib/payables-import.ts";

const unit="sorocaba",salto="salto_de_pirapora",today="2026-12-28";
const header=["Fornecedor","Vencimento","Saldo em aberto"];
const csv=(contents)=>new File([contents],"contas.csv");
const parse=(file,code=unit)=>readOpenBills(file,code,today);
const minimal=(body)=>csv(header.join(";")+"\r\n"+body);
const build=(rows,change=()=>{},bookType="xlsx")=>{
  const book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(book,sheet,"Contas");
  change(book,sheet);
  return XLSX.write(book,{bookType,type:"buffer",compression:true});
};
const xlsx=(bytes)=>new File([bytes],"contas.xlsx");

test("CSV local respeita a unidade, os centavos, as aspas e o saldo já calculado",async()=>{
  const file=csv('\uFEFFUnidade;ID do título;Fornecedor;Categoria;Vencimento;Saldo em aberto (R$);Tipo de custo;Juros;Multa;Situação\r\n'
    +'Salto de Pirapora;00044;"Loja ""Sul""; matriz";Material;31/12/2026;R$ 1.234,56;Variável;4,33;0;Pago parcialmente\r\n'
    +'Salto;00045;Loja Sul;;2027-01-15;150;Fixo;;;A vencer\r\n');
  const bills=await parse(file,salto);
  assert.deepEqual(bills,[
    {id:"00044",supplier:'Loja "Sul"; matriz',category:"Material",due:"2026-12-31",cents:123456,
      kind:"variable",interestCents:433,penaltyCents:0},
    {id:"00045",supplier:"Loja Sul",category:"Sem categoria",due:"2027-01-15",cents:15000,
      kind:"fixed",interestCents:null,penaltyCents:null},
  ]);
  await assert.rejects(parse(file),/unidade/i);
  const [bill]=await parse(csv('Favorecido,Data de vencimento,Valor em aberto\nLoja,28/12/2026,"0,01"'));
  assert.equal(bill.id,"2");
  assert.equal(bill.kind,"unknown");
  assert.equal(bill.cents,1);
});

test("filtra baixas explícitas sem classificar casos incertos ou misturar unidades",async()=>{
  const prefix="Clínica;Fornecedor;Vencimento;Saldo a pagar;Status\n";
  const valid="Sorocaba;Loja;20/12/2026;20,00;Vencido\n";
  const removed=["Liquidada","Cancelado","Quitado","Recusada","Pago","Baixado"]
    .map(s=>"Sorocaba;Loja;01/12/2026;0,00;"+s).join("\n");
  assert.equal((await parse(csv(prefix+valid+removed))).length,1);
  await assert.rejects(parse(csv(prefix+removed)),/Nenhuma conta/);
  await assert.rejects(parse(csv(prefix+valid+"Salto;Loja;01/12/2026;0,00;Pago")),/unidade/);
  for(const state of ["","Provisório","A conferir","Pago ou pendente"]){
    await assert.rejects(parse(csv(prefix+valid+"Sorocaba;Loja;01/12/2026;12,00;"+state)),/situação/);
  }
});

test("recusa totais, valores ambíguos, referências inseguras e datas impossíveis",async()=>{
  for(const text of ["Total;01/01/2027;125","Subtotal;01/01/2027;80","Loja;30/02/2026;7",
    "Loja;01/02/26;100","Loja;1989-12-31;100","Loja;2101-01-01;100","Loja;45000;1",
    ...["","0","-1","1.234","1,234","12.00","1.2.3","1 2","1e3","1.000.000.000,00"]
      .map(n=>"Loja;01/03/2027;"+n),
    '"Loja;01/01/2027;1','Loja;01/01/2027;10;10',";01/03/2027;1",
    "A".repeat(121)+";01/03/2027;1", "A\tB;01/03/2027;1"]){
    await assert.rejects(parse(minimal(text)));
  }
  assert.equal((await parse(minimal("Loja;01/01/1990;999.999.999,99")))[0].cents,99999999999);
  await assert.rejects(parse(csv("Fornecedor;Vencimento;Valor\nLoja;01/01/2027;1")),/Saldo em aberto/);
  await assert.rejects(parse(csv("Fornecedor;Vencimento;Saldo;Valor em aberto\nLoja;01/01/2027;1;2")),/repetidas/);
  for(const [column,value] of [["Juros","-2"],["Juros (%)","10"],["Multa","1,001"],["Tipo de custo","Misto"],
    ["ID","X".repeat(101)],["ID","A\tB"],["Categoria","X".repeat(121)]]){
    await assert.rejects(parse(csv("Fornecedor;Vencimento;Saldo;"+column+"\nLoja;01/01/2027;1;"+value)));
  }
});

test("rejeita IDs repetidos e linhas indistinguíveis sem ID",async()=>{
  const row="Loja;01/01/2027;1,00";
  const first="Fornecedor;Vencimento;Saldo;ID\n"+row+";AAA\n";
  await assert.rejects(parse(minimal(row+"\n"+row)),/duplicidade/);
  await assert.rejects(parse(csv(first+row+";")),/duplicidade/);
  await assert.rejects(parse(csv(first+"Outra loja;01/01/2027;3;aaa")),/duplicidade/);
  assert.equal((await parse(csv(first+row+";BBB"))).length,2);
});

test("Excel lê células de data nos dois calendários e valores numéricos com precisão de centavo",async()=>{
  for(const date1904 of [false,true]){
    const serial=(Date.UTC(2027,1,28)-(date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,30)))/86400000;
    const data=build([[...header,"ID do título"],["Loja",serial,1234.56,1234]],(b,s)=>{
      b.Workbook={WBProps:{date1904}}; s.B2.z="dd/mm/yyyy";
    });
    const [bill]=await parse(xlsx(data));
    assert.equal(bill.id,"1234");
    assert.equal(bill.due,"2027-02-28");
    assert.equal(bill.cents,123456);
  }
  await assert.rejects(parse(xlsx(build([header,["Loja","2027-01-01",12.345]]))));
  await assert.rejects(parse(xlsx(build([header,["Loja","2027-01-01",.5]],(_,s)=>{s.C2.z="0%";}))));
});

test("não aceita fórmulas, macros ou links, nem reproduz dados nas falhas",async()=>{
  for(const prefix of ["=","+","@"," -","\t="]){
    await assert.rejects(parse(minimal(prefix+'CONFIDENCIAL;01/01/2027;1')),e=>!e.message.includes('CONFIDENCIAL'));
  }
  const rows=[header,["Loja","2027-01-02",20]];
  for(const bytes of [
    build(rows,(_,s)=>{s.C2.f="10+10";}),
    build(rows,(_,s)=>{s.A2.l={Target:"https://example.invalid/"};}),
    build(rows,()=>{},"xlsm"),
    build(rows,b=>XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(rows),"Segunda")),
    build(rows,b=>{b.Workbook={Sheets:[{Hidden:1}]};}),
  ])await assert.rejects(parse(xlsx(bytes)));
  await assert.rejects(parse(new File([build(rows)],"arquivo.xlsm")),/CSV ou XLSX/);
  await assert.rejects(parse(xlsx("não é XLSX")));
});

test("limita o arquivo, tamanho expandido e quantidade de linhas antes de salvar",async()=>{
  await assert.rejects(parse(csv("a".repeat(2*1024*1024+1))),/2 MB/);
  const records=Array.from({length:1000},(_,i)=>"Fornecedor "+i+";01/01/2027;1").join("\n");
  assert.equal((await parse(minimal(records))).length,1000);
  await assert.rejects(parse(minimal(records+"\nOutra loja;01/01/2027;1")),/1.000/);
  const oversized=build([header,["Loja","2027-01-01",1]]);
  const central=oversized.readUInt32LE(oversized.length-6);
  const local=oversized.readUInt32LE(central+42);
  for(const n of [1,0,100000000]){
    const buf=Buffer.from(oversized);
    buf.writeUInt32LE(n,central+24);
    buf.writeUInt32LE(n,local+22);
    await assert.rejects(parse(xlsx(buf)));
  }
});

test("o modelo em branco pode ser baixado, preenchido e lido sem dados anteriores",async t=>{
  const originalDocument=globalThis.document,originalWindow=globalThis.window;
  const link={click(){this.clicked=true;},remove(){this.removed=true;}};
  let downloaded;
  t.mock.method(URL,"createObjectURL",blob=>{downloaded=blob;return "blob:teste";});
  globalThis.document={createElement:()=>link,body:{appendChild:()=>{}}};
  globalThis.window={setTimeout:fn=>fn()};
  t.after(()=>{
    if(originalDocument)globalThis.document=originalDocument;else delete globalThis.document;
    if(originalWindow)globalThis.window=originalWindow;else delete globalThis.window;
  });
  await downloadOpenBillsTemplate(unit);
  assert.ok(link.clicked&&link.removed);
  assert.equal(link.download,"LYVRA-contas-em-aberto-sorocaba.xlsx");
  const raw=await downloaded.arrayBuffer();
  await assert.rejects(parse(xlsx(raw)),/Nenhuma conta/);
  const book=XLSX.read(raw,{type:"array"});
  assert.deepEqual(book.SheetNames,["Sorocaba"]);
  const sheet=book.Sheets.Sorocaba;
  assert.equal(XLSX.utils.sheet_to_json(sheet,{header:1}).length,1);
  XLSX.utils.sheet_add_aoa(sheet,[["Sorocaba","A","Loja","Material","2027-01-01",150,"Fixo",0,0,"Em aberto"]],{origin:-1});
  const [bill]=await parse(xlsx(XLSX.write(book,{bookType:"xlsx",type:"buffer"})));
  assert.equal(bill.supplier,"Loja");
  assert.equal(bill.cents,15000);
});
