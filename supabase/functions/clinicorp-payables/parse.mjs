const check = (ok) => { if (!ok) throw Error("invalid_payload"); };
const days=["January","February","March","April","May","June","July","August","September","October","November","December"];
function date(d) {
  check(typeof d==="string" && /^\d{4}-\d\d-\d\d$/.test(d) && new Date(d+"T00:00:00Z").toISOString().slice(0,10)===d);
  return d;
}
export function plus(day,n) {
  return new Date(Date.parse(date(day)+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
}
function cents(value) {
  check(Number.isFinite(value) && value>=0);
  const [base,exp="0"]=String(value).split("e");
  const c=Math.round(Number(base+"e"+(Number(exp)+2)));
  check(Number.isSafeInteger(c) && c<1e15);
  return c;
}

function windowAmount(rows, start, end, business) {
  const expected=new Set();
  for(let day=start;day<=end;day=plus(day,1)) expected.add(days[Number(day.slice(5,7))-1]);
  check(Array.isArray(rows)&&rows.length===expected.size);
  for(const r of rows) {
    check(expected.delete(r.month));
    for (const id of [r.BusinessId,r.ClinicId]) check(id===undefined||String(id)===business);
  }
  // A missing monthly value invalidates just that indicator and window.
  // Still validate every other row, including rows after an explicit null.
  function amount(key) {
    let sum=0,complete=true;
    for (const row of rows) {
      check(Object.hasOwn(row,key));
      if (row[key]===null) complete=false;
      else sum+=cents(row[key]);
      check(sum<1e15);
    }
    return complete ? sum : null;
  }
  return [amount("in_forecast"),amount("out_forecast")];
}

// The API groups by month even for a request crossing December/January.
// Read both complete windows independently. Never treat a null forecast
// for the intervening days as zero or add the week to the 30-day amount.
export function forecast(week,full,today,business) {
  const [in7,out7]=windowAmount(week,today,plus(today,6),business);
  const [in30,out30]=windowAmount(full,today,plus(today,29),business);
  check([in7,out7,in30,out30].some(value=>value!==null));
  check(in7===null || in30===null || in7<=in30);
  check(out7===null || out30===null || out7<=out30);
  return {today,in7,out7,in30,out30};
}

export function classify(summary,business,from,to) {
  check(String(summary.ClinicId)===business && summary.From===date(from) && summary.To===date(to) && from<=to);
  check(Array.isArray(summary.values));
  const groups=new Map(),ids=new Set();
  for (const r of summary.values) {
    if (r.Type!=="CREDIT" || r.BusinessId!==summary.ClinicId || r.Open==="X")continue;
    check(r.Open===""&&Number.isSafeInteger(r.id)&&r.id>0&&!ids.has(r.id));
    ids.add(r.id);
    const raw=String(r.AtomicDate);
    const day=date(raw.slice(0,4)+"-"+raw.slice(4,6)+"-"+raw.slice(6));
    check(day>=from&&day<=to);
    const category=r.Category?.trim().replace(/\s+/g," ")||"Sem categoria";
    check(category.length<=120&&!/\p{Cc}/u.test(category));
    const kind=r.AP_Classification==="fixedCost"?"fixed":r.AP_Classification==="variableCost"?"variable":"unknown";
    const key=JSON.stringify([day,category,kind]);
    const group=groups.get(key)??{day,category,kind,count:0,cents:0};
    const amount=cents(r.Amount);
    check(amount>0);
    group.cents+=amount;group.count++;
    check(group.cents<1e15);
    groups.set(key,group);
    check(groups.size<=10000);
  }
  return [...groups.values()];
}

export async function readPurchases(get,business,today) {
  let after=null;
  const rows=[];
  const ref=/^[a-zA-Z0-9._/-]{1,100}$/;
  for(let page=0;page<50;page++){
    const result=await get(after);
    check(result.business===business && Array.isArray(result.items) && result.items.length<=200);
    check(typeof result.more==="boolean"&&(!result.more||result.items.length===200));
    for(const item of result.items) {
      const {id,code,reference,date:day,status}=item;
      check(typeof id==="string"&&/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)&&(!after||id>after));
      check(typeof code==="string"&&ref.test(code)&&(reference===null||(typeof reference==="string"&&ref.test(reference))));
      check(date(day)<=today && ["comprado","recebido"].includes(status));
      rows.push({id,code,reference,date:day,status});
      after=id;
    }
    if(!result.more)return rows;
  }
  throw Error("too_many_orders");
}
