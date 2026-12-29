import {checkBill,readOpenBills,type BillSourceGuard,type OpenBill} from "./payables-import.ts";
import type { Code } from "./payables.ts";
export {BillReportError} from "./payables-import.ts";

export type ClosedBill=Pick<OpenBill,"id"|"supplier"|"due">&{status:"paid"|"cancelled"};
export type RobotBatch={items:OpenBill[];closed:ClosedBill[]};

const paymentColumns=new Set([
  "pagamento","pagto","pgto","pago","paga","pagoem","pagaem","datapagamento","datadepagamento",
  "datadopagamento","dtpagamento","dtpagto","dtpgto","datapagto","datapgto","datadoultimopagamento",
  "datadebaixa","datadabaixa","databaixa","baixadoem","datadeliquidacao","liquidadoem",
  "valorpago","valorpagamento","valordopagamento","valordepagamento","totalpago","valorliquidado",
  "valorjapago","valortotalpago","valorpagoateagora",
]);

export async function parseRobotBatch(file:File,today:string,unit:Code="sorocaba"):Promise<RobotBatch>{
  const branch=unit==="salto_de_pirapora" ? "Salto de Pirapora" : "Sorocaba";
  const matches=unit==="salto_de_pirapora"
    ? /^(?:casal[\s-]*odonto[\s-]+)?salto(?:[\s-]+de[\s-]+pirapora)?$/i
    : /^(?:casal[\s-]*odonto[\s-]+)?sorocaba$/i;
  const closed:ClosedBill[]=[];
  const ids=new Set<string>();
  const guard:BillSourceGuard=(labels,cols)=>{
    checkBill(labels[cols.get("balance")??-1]==="saldoemaberto",
      "O relatório precisa da coluna Saldo em aberto. Valor não informa quanto falta pagar.");
    const unitColumn=cols.get("unit"),statusColumn=cols.get("status");
    checkBill(unitColumn!==undefined,"O relatório precisa identificar a unidade de "+branch+".");
    checkBill(["iddaparcela","iddotitulo"].includes(labels[cols.get("id")??-1]),
      "Inclua a coluna ID da parcela ou ID do título.");
    checkBill(statusColumn!==undefined,"Inclua a situação de cada título.");
    const payments=labels.flatMap((label,col)=>paymentColumns.has(label)?[col]:[]);

    return ({line,values,id,supplier,due,status,closed:isClosed,cents})=>{
      // The manual reader tolerates punctuation. An unattended run must not
      // treat an uncertain label (for instance, "Pago?") as a confirmed fact.
      checkBill(matches.test(String(values[unitColumn]).trim()),
        "Confira a unidade. O relatório precisa identificar "+branch+".",line);
      checkBill(/^[\p{L} ]+$/u.test(String(values[statusColumn]).normalize("NFC").trim()),
        "Confira a situação do título.",line);
      checkBill(id,"Informe o ID da parcela ou do título.",line);
      const key=id.toLowerCase();
      checkBill(!ids.has(key),"Há um ID de parcela ou título em duplicidade.",line);
      ids.add(key);
      if(!isClosed){
        checkBill(!payments.some(col=>String(values[col]??"").trim()),
          "Há pagamento informado em um título em aberto. Confira a situação e o saldo.",line);
        return;
      }
      checkBill(cents===0,"Uma baixa precisa de saldo em aberto igual a zero.",line);
      // Only an explicit final status can close a previously open title.
      const paid=/^(?:pag|liquidad|quitad)[oa]$/.test(status);
      const cancelled=/^cancelad[oa]$/.test(status);
      checkBill(paid || cancelled,"A situação da baixa precisa indicar pagamento ou cancelamento.",line);
      closed.push({id,supplier,due,status:paid?"paid":"cancelled"});
    };
  };
  const items=await readOpenBills(file,unit,today,guard);
  return {items,closed};
}

export async function parseRobotReport(file:File,today:string):Promise<OpenBill[]>{
  return (await parseRobotBatch(file,today)).items;
}
