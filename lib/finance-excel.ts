import { utils } from "xlsx";
import type { FinanceReport } from "./finance-report-pdf";

function cell(text:string) {
  const n=text.replace(/\s/g,"");
  if (/^-?R\$-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/.test(n)) {
    const v=Number(n.replace("R$","").replaceAll(".","").replace(",","."));
    if(Number.isFinite(v))return {t:"n",v,z:'"R$" #,##0.00'};
  }
  if (/^-?\d+(?:,\d+)?%$/.test(n))return {t:"n",v:Number(n.slice(0,-1).replace(",","."))/100,z:"0.00%"};
  // Imported labels, including strings that look like formulas, are always text.
  return {t:"s",v:text.replace(/\r?\n/g," · ")};
}

export function excelReport(data:FinanceReport) {
  const book=utils.book_new();
  const sheet=(name:string,title:string,subtitle:string,rows:string[][])=>{
    if(!data.columns.length||rows.some(row=>row.length!==data.columns.length))throw Error("Colunas incompatíveis");
    const ws=utils.aoa_to_sheet([[title],[subtitle],[],data.columns,...rows.map(row=>row.map(cell))]);
    const last=data.columns.length-1;
    ws["!merges"]=[0,1].map(r=>({s:{r,c:0},e:{r,c:last}}));
    ws["!rows"]=[{hpt:22},{hpt:40}];
    ws["!cols"]=data.columns.map((label,i)=>({wch:Math.min(75,Math.max(17,label.length+6,...rows.slice(0,300).map(r=>r[i].replace(/\r?\n/g," · ").length+3)))}));
    ws["!autofilter"]={ref:utils.encode_range({s:{r:3,c:0},e:{r:rows.length+3,c:last}})};
    utils.book_append_sheet(book,ws,name);
  };
  sheet("Relatório",data.title,data.subtitle,data.rows);
  if(data.supplement)sheet("Detalhes",data.supplement.title,data.supplement.subtitle,data.supplement.rows);
  return book;
}
