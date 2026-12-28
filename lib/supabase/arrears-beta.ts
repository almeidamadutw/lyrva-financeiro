// Independent illustrative portfolio. Never accesses the live payment history.
export function annualArrearsBeta(year:number,today:string):Response {
  const currentYear=Number(today.slice(0,4));
  if(!Number.isInteger(year)||year<2026||year>Math.max(2027,currentYear))
    return Response.json({code:"22023",message:"Confira o ano solicitado."},{status:400});
  const units=["sorocaba","salto_de_pirapora"].map((code,index)=>{
    const factor=index===0?3:2;
    let balance=273400*factor;
    const months=[];
    for(let y=2026;y<=year;y++){
      for(let n=1;n<=12;n++){
        const month=y+"-"+String(n).padStart(2,"0")+"-01";
        if(month>today){
          if(y===year)months.push({month,state:"future",asOf:null,warning:null,unverified:null,
            openingCents:null,newCents:null,recoveredCents:null,renegotiatedCents:null,discountCents:null,
            cancelledCents:null,adjustmentCents:null,closingCents:null});
          continue;
        }
        const live=month.slice(0,7)===today.slice(0,7);
        const asOf=live?new Date().toISOString():new Date(Date.UTC(y,n,1,2,59,59)).toISOString();
        const scale=live?Number(today.slice(-2))/new Date(Date.UTC(y,n,0)).getUTCDate():1;
        const amount=(value:number)=>Math.round(value*scale*factor);
        const openingCents=balance;
        const newCents=amount(124000+(n*10327)%42000);
        const recoveredCents=amount(105000+(n*13145)%28500);
        const renegotiatedCents=amount(10900+n*300);
        const discountCents=amount(3450+n*60);
        const cancelledCents=n%3?0:amount(5600);
        const adjustmentCents=amount(n%2?-1200:2100);
        balance+=newCents-recoveredCents-renegotiatedCents-discountCents-cancelledCents+adjustmentCents;
        if(y===year)months.push({month,state:live?"live":"closed",asOf,warning:null,unverified:0,
          openingCents,newCents,recoveredCents,renegotiatedCents,discountCents,cancelledCents,adjustmentCents,closingCents:balance});
      }
    }
    return {code,months};
  });
  return Response.json({year,today,readAt:new Date().toISOString(),units});
}
