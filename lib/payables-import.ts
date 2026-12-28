type Unit = "sorocaba" | "salto_de_pirapora";
export type OpenBill = {
  id:string; supplier:string; category:string; due:string; cents:number;
  kind:"fixed"|"variable"|"unknown"; interestCents:number|null; penaltyCents:number|null;
};

const units={sorocaba:"Sorocaba",salto_de_pirapora:"Salto de Pirapora"};
const headers={
  unit:["Unidade","Clínica","Filial","Unidade da clínica"],
  id:["ID do título","ID","Identificador","Referência","Código do título","ID da conta","ID da parcela","ID do lançamento","Número do título"],
  supplier:["Fornecedor","Nome do fornecedor","Favorecido","Credor","Razão social"],
  category:["Categoria","Categoria da despesa","Plano de contas","Categoria financeira"],
  due:["Vencimento","Data de vencimento","Data vencimento","Dt. vencimento","Data de venc.","Vence em"],
  balance:["Saldo em aberto","Valor em aberto","Saldo a pagar","Saldo devedor","Valor pendente","Valor restante","Saldo restante","Saldo","Em aberto"],
  kind:["Tipo de custo","Tipo de despesa","Custo fixo ou variável","Fixo/variável","Natureza do custo"],
  interest:["Juros","Valor dos juros","Juros em reais"],
  penalty:["Multa","Multas","Valor da multa","Multa em reais"],
  status:["Situação","Status","Situação do título","Status do pagamento","Situação da conta","Situação do pagamento","Status da conta"],
};
type Field=keyof typeof headers;
type Row={line:number;values:(string|number)[]};
const maxRows=1000, maxColumns=80, maxBytes=2*1024*1024;
class ReportError extends Error {}
function check(valid:unknown,message:string,line?:number):asserts valid {
  if(!valid)throw new ReportError((line?"Linha "+line+". ":"")+message);
}
export {ReportError as BillReportError,check as checkBill};
const badSheet="Use um XLSX simples, sem fórmulas, macros, vínculos externos ou conteúdo incorporado.";
const limit="Use até 1.000 linhas preenchidas, 80 colunas e um arquivo de até 2 MB.";
const normalized=(value:string)=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");
const plain=(value:unknown)=>String(value??"").trim().normalize("NFC");
const dayPattern=/^\d{4}-\d{2}-\d{2}$/;
function dateIsValid(day:string) {
  return dayPattern.test(day) && day>="1990-01-01" && day<="2100-12-31"
    && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day;
}

function amount(raw:string|number|undefined,line:number) {
  if(!plain(raw))return null;
  const error="Informe valores em reais, como 1.250,00, com até duas casas decimais.";
  let cents:number;
  if(typeof raw==="number"){
    cents=Math.round(raw*100);
    check(Math.abs(raw*100-cents)<0.00005,error,line);
  }else{
    const value=plain(raw).replace(/^R\$\s*/i,"");
    check(/^(?:\d+(?:,\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{1,2})$/.test(value),error,line);
    const [whole,fraction=""]=value.split(",");
    cents=Number(whole.replaceAll(".","")+fraction.padEnd(2,"0"));
  }
  check(Number.isSafeInteger(cents) && cents>=0 && cents<=99999999999,error,line);
  return cents;
}

// Stream each entry before SheetJS sees the archive, checking both declared and
// actual sizes. A forged small size cannot bypass the expansion budget.
export async function validateArchive(bytes:ArrayBuffer,expectedSheets:1|2=1) {
  const view=new DataView(bytes);
  const u16=(pos:number)=>view.getUint16(pos,true);
  const u32=(pos:number)=>view.getUint32(pos,true);
  const end=bytes.byteLength-22;
  check(end>0 && u32(0)===0x04034b50 && u32(end)===0x06054b50 && !u16(end+20),badSheet);
  let at=u32(end+16), expanded=0, sheets=0;
  const directory=at,count=u16(end+10),names=new Set<string>();
  check(count>0 && count<=96 && !u32(end+4) && u16(end+8)===count && directory+u32(end+12)===end,badSheet);
  const decode=(start:number,length:number)=>new TextDecoder("utf-8",{fatal:true}).decode(new Uint8Array(bytes,start,length));
  for(let i=0;i<count;i++){
    check(u32(at)===0x02014b50,badSheet);
    const flags=u16(at+8), method=u16(at+10), compressed=u32(at+20), size=u32(at+24);
    const n=u16(at+28),name=decode(at+46,n),offset=u32(at+42);
    at+=46+n+u16(at+30)+u16(at+32);
    check(at<=end && !names.has(name) && !/(?:\.\.|\\|externalLinks|embeddings|activeX|macrosheets|vbaProject)/i.test(name)
      && /(?:\.xml|\.rels|\/)$/i.test(name),badSheet);
    names.add(name);
    if(/^xl\/worksheets\/[^/]+\.xml$/i.test(name))sheets++;
    check(!(flags&1) && (method===0||method===8) && u32(offset)===0x04034b50
      && u16(offset+6)===flags && u16(offset+8)===method && u16(offset+26)===n
      && decode(offset+30,n)===name,badSheet);
    check((u32(offset+18)===compressed && u32(offset+22)===size)
      || ((flags&8) && !u32(offset+18) && !u32(offset+22)),badSheet);
    const start=offset+30+n+u16(offset+28);
    expanded+=size;
    check(expanded<=8*1024*1024 && size<=Math.max(1024,compressed*150)
      && start+compressed<=directory && (method!==0 || compressed===size),badSheet);
    if(!size && !compressed)continue;
    let data=new Uint8Array(bytes,start,compressed);
    if(method===8){
      const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      data=new Uint8Array(size);
      let read=0;
      for(;;){
        const chunk=await reader.read();
        if(chunk.done)break;
        if(read+chunk.value.length>size){await reader.cancel();throw new ReportError(badSheet);}
        data.set(chunk.value,read);
        read+=chunk.value.length;
      }
      check(read===size,badSheet);
    }
    const xml=new TextDecoder("utf-8",{fatal:true}).decode(data);
    check(!/(?:\x00|<!DOCTYPE|<!ENTITY|<Override\b[^>]*(?:macroenabled|vbaproject)|targetmode\s*=\s*["']external["']|<(?:\w+:)?(?:f|formula|externalLink|oleObject|hyperlink)\b)/i.test(xml),badSheet);
  }
  check(at===end && names.has("[Content_Types].xml") && names.has("xl/workbook.xml") && sheets===expectedSheets,
    expectedSheets===1 ? "Exporte uma única aba de contas a pagar em XLSX." : "Exporte as duas abas de contas a pagar em XLSX.");
}

async function spreadsheet(bytes:ArrayBuffer):Promise<Row[]> {
  await validateArchive(bytes);
  const XLSX=await import("xlsx");
  const book=XLSX.read(bytes,{type:"array",cellFormula:true,cellNF:true,cellHTML:false,cellText:false});
  check(book.SheetNames.length===1 && !book.Workbook?.Sheets?.[0]?.Hidden,badSheet);
  const sheet=book.Sheets[book.SheetNames[0]];
  check(sheet && !sheet["!merges"]?.length,badSheet);
  const rows=new Map<number,Row>();
  for(const key of Object.keys(sheet)){
    if(key.startsWith("!"))continue;
    const cell=sheet[key];
    check(!cell.f && !cell.F && !cell.l && cell.t!=="e",badSheet);
    if(cell.t==="z" || !plain(cell.v))continue;
    const {r,c}=XLSX.utils.decode_cell(key);
    check(r>=0 && c>=0 && c<maxColumns && r<1048576,limit);
    const row=rows.get(r)??{line:r+1,values:[]};
    const value=cell.v;
    check(!String(cell.z??"").includes("%"),"Use valores monetários no lugar de percentuais.",r+1);
    check(typeof value==="number" || typeof value==="string",badSheet);
    if(typeof value==="number" && /[dy]/i.test(String(cell.z??"").replace(/"[^"]*"|\[[^\]]*\]/g,""))){
      check(Number.isInteger(value) && value>0 && value<100000,"Confira a data da planilha.",r+1);
      const epoch=book.Workbook?.WBProps?.date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,30);
      row.values[c]=new Date(epoch+value*86400000).toISOString().slice(0,10);
    }else row.values[c]=value;
    rows.set(r,row);
    check(rows.size<=maxRows+1,limit);
  }
  return [...rows.values()].sort((a,b)=>a.line-b.line);
}

function csv(bytes:ArrayBuffer):Row[] {
  let input:string;
  try{input=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}
  catch{input=new TextDecoder("windows-1252").decode(bytes);}
  input=input.replace(/\r\n?/g,"\n").replace(/^\n+/,"");
  const separator=input.startsWith("sep=;")||input.slice(0,input.indexOf("\n")).includes(";")?";":",";
  if(input.startsWith("sep="+separator+"\n"))input=input.slice(6);
  const result:Row[]=[];
  const error="Confira aspas e separadores do CSV. Use ponto e vírgula entre as colunas.";
  for(const [index,line] of input.split("\n").entries()){
    if(!line.trim())continue;
    const values:string[]=[];
    let value="",quoted=false,closed=false;
    for(let i=0;i<=line.length;i++){
      const ch=line[i];
      if(quoted && ch==='"' && line[i+1]==='"'){value+='"';i++;}
      else if(quoted && ch==='"'){quoted=false;closed=true;}
      else if(!quoted && (ch===separator || i===line.length)){
        values.push(value);value="";closed=false;
        check(values.length<=maxColumns,limit);
      }else if(ch==='"' && !value && !closed)quoted=true;
      else{
        check(!closed && (quoted || ch!=='"') && i<line.length,error,index+1);
        value+=ch;
      }
    }
    if(!values.some(v=>v.trim()))continue;
    check(!quoted && (!result.length||values.length===result[0].values.length),error,index+1);
    result.push({line:index+1,values});
    check(result.length<=maxRows+1,limit);
  }
  return result;
}

const statuses={
  open:["aberto","aberta","emaberto","apagar","pendente","vencida","vencido","avencer","atrasada","atrasado","ematraso","naopago","naopaga","parcial","parcialmentepago","parcialmentepaga","pagoparcialmente","pagaparcialmente"],
  closed:["pago","paga","liquidado","liquidada","cancelado","cancelada","recusado","recusada","quitado","quitada","baixado","baixada","excluido","excluida"],
};
// A source can require additional columns and inspect explicit closures before
// filtering them out. The manual import keeps accepting its original layouts.
export type BillSourceGuard=(labels:readonly string[],cols:ReadonlyMap<Field,number>)=>
  (row:{line:number; values:readonly (string|number)[]; id:string; supplier:string; due:string;
    status:string; closed:boolean; cents:number|null})=>void;

function readRows(rows:Row[],unit:Unit,guard?:BillSourceGuard):OpenBill[]{
  const [header,...body]=rows;
  const cols=new Map<Field,number>();
  const keys=Object.keys(headers) as Field[];
  for(const row of rows){
    for(const cell of row.values)if(typeof cell==="string"){
      check(!/[\p{Cc}\p{Cf}]/u.test(cell) && !/^[=+\-@]/.test(cell.trim()),
        "Remova fórmulas e caracteres de controle da planilha.",row.line);
    }
  }
  const index=new Map(keys.flatMap(key=>headers[key].map(name=>[normalized(name),key] as const)));
  const labels=header?.values.map(cell=>normalized(plain(cell).replace(/\s*\(?R\$\)?$/i,"")))??[];
  labels.forEach((label,col)=>{
    const key=index.get(label);
    if(!key)return;
    check(!String(header.values[col]).includes("%"),"Use valores monetários no lugar de percentuais.");
    check(!cols.has(key),"Há colunas repetidas. Use o modelo de contas em aberto.");
    cols.set(key,col);
  });
  const verify=guard?.(labels,cols);
  check(cols.has("supplier") && cols.has("due") && cols.has("balance"),
    "A primeira linha precisa de Fornecedor, Vencimento e Saldo em aberto.");
  const ids=new Set<string>(), lines=new Map<string,boolean>(), bills:OpenBill[]=[];
  for(const {line,values} of body){
    const get=(key:Field)=>values[cols.get(key)??-1];
    if(cols.has("unit")){
      const branch=normalized(plain(get("unit"))).replace(/^casalodonto/,"");
      check(branch===unit.replaceAll("_","") || (unit==="salto_de_pirapora" && branch==="salto"),
        "Confira a unidade. O arquivo precisa conter somente a clínica selecionada.",line);
    }
    const supplier=plain(get("supplier"));
    check(!/^(?:sub)?total(?:geral|do(?:dia|mes|periodo))?$/.test(normalized(supplier)),
      "Remova os totais e deixe apenas os títulos.",line);
    const status=normalized(plain(get("status")));
    const closed=statuses.closed.includes(status);
    if(closed && !verify)continue;
    check(!cols.has("status") || closed || statuses.open.includes(status),"Confira a situação do título.",line);
    check(typeof get("supplier")==="string" && supplier.length>0 && supplier.length<=120,
      "Preencha o fornecedor com até 120 caracteres.",line);
    const title=get("id"), explicit=plain(title);
    const id=explicit||String(line);
    check(id.length<=100 && (typeof title!=="number" || (Number.isSafeInteger(title) && title>=0)),
      "Confira o identificador do título, com até 100 caracteres.",line);
    const category=plain(get("category"))||"Sem categoria";
    check(category.length<=120,"Informe uma categoria de até 120 caracteres.",line);
    const due=plain(get("due")).replace(/^(\d{2})\/(\d{2})\/(\d{4})$/,"$3-$2-$1");
    check(dateIsValid(due),"Use vencimento válido em DD/MM/AAAA ou AAAA-MM-DD de 1990 a 2100.",line);
    const cents=amount(get("balance"),line);
    verify?.({line,values,id:explicit,supplier,due,status,closed,cents});
    if(closed)continue;
    check(cents!==null && cents>0,"O saldo em aberto deve ser positivo.",line);
    const cost=normalized(plain(get("kind")));
    const kind=["fixo","fixa","custofixo","despesafixa"].includes(cost)?"fixed":
      ["variavel","custovariavel","despesavariavel"].includes(cost)?"variable":"unknown";
    check(kind!=="unknown" || ["","naoinformado","naoinformada","naoclassificado","naoclassificada","indefinido","indefinida"].includes(cost),
      "Informe custo fixo, variável ou deixe em branco.",line);
    const bill={supplier,category,due,cents,kind,interestCents:amount(get("interest"),line),
      penaltyCents:amount(get("penalty"),line)} satisfies Omit<OpenBill,"id">;
    const signature=JSON.stringify(bill).toLowerCase();
    // Distinct explicit IDs can have the same amount, supplier and due date.
    // Without both IDs the second row cannot safely be distinguished.
    check(!ids.has(id.toLowerCase()) && (!lines.has(signature) || (explicit && lines.get(signature))),
      "Há um título ou linha em duplicidade.",line);
    ids.add(id.toLowerCase());lines.set(signature,!!explicit);
    bills.push({id,...bill});
  }
  check(bills.length>0,"Nenhuma conta em aberto foi encontrada. A posição atual será mantida.");
  return bills;
}

export async function readOpenBills(file:File,unit:Unit,today:string,guard?:BillSourceGuard):Promise<OpenBill[]> {
  check(Object.hasOwn(units,unit) && dateIsValid(today),"Confira a unidade e a data da posição.");
  check(file.size>0 && file.size<=maxBytes,limit);
  if(guard)check(/\.xlsx$/i.test(file.name),"A leitura automática exige um arquivo XLSX.");
  else check(/\.(csv|xlsx)$/i.test(file.name),"Use um arquivo CSV ou XLSX.");
  try{
    const bytes=await file.arrayBuffer();
    check(bytes.byteLength===file.size,limit);
    return readRows(/\.csv$/i.test(file.name)?csv(bytes):await spreadsheet(bytes),unit,guard);
  }catch(error){
    if(error instanceof ReportError)throw error;
    if(guard)throw new ReportError("Não foi possível ler o XLSX. Exporte uma nova cópia do relatório.");
    throw new ReportError("Não foi possível ler o arquivo. Exporte uma nova cópia em CSV ou XLSX.");
  }
}

export async function downloadOpenBillsTemplate(unit:Unit):Promise<void>{
  check(Object.hasOwn(units,unit),"Confira a unidade selecionada.");
  const XLSX=await import("xlsx");
  const book=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet([Object.values(headers).map(names=>names[0])]);
  sheet["!cols"]=[23,22,36,25,18,24,21,16,16,21].map(wch=>({wch}));
  XLSX.utils.book_append_sheet(book,sheet,units[unit]);
  const bytes=XLSX.write(book,{type:"array",bookType:"xlsx",compression:true});
  const link=document.createElement("a");
  const url=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
  try{
    link.href=url;
    link.download="LYVRA-contas-em-aberto-"+unit+".xlsx";
    document.body.appendChild(link);
    link.click();
  }finally{
    link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
}
