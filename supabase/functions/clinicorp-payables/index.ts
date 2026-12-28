import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { classify, forecast, plus, readPurchases } from "./parse.mjs";

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}});
const prefixes={sorocaba:"CLINICORP_SOROCABA",salto_de_pirapora:"CLINICORP_SALTO"} as const;
const endpoint="https://kxhawonmgcsqkdthakci.supabase.co/rest/v1/rpc/lyvra_purchases";
Deno.serve(async req=>{
  const header=req.headers.get("x-lyvra-cron-key");
  if(req.method!=="POST"||!header)return reply({ok:false},401);
  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {auth:{persistSession:false,autoRefreshToken:false}});
  const {data:keys}=await db.from("system_secrets").select("key,secret")
    .in("key",["clinicorp_auto_sync_key","sterya_purchase_token","sterya_purchase_anon"]);
  const creds=Object.fromEntries((keys??[]).map(r=>[r.key,r.secret]));
  if (!creds.clinicorp_auto_sync_key||header!==creds.clinicorp_auto_sync_key) return reply({ok:false},403);
  const results=await Promise.all((Object.keys(prefixes) as (keyof typeof prefixes)[]).map(async code=>{
    const {data:j,error}=await db.rpc("claim_payable_reports",{p_code:code});
    if(error||!j)return {code,ok:!error,status:error?"claim":"idle"};
    let retry=1800,blocked=false;
    const payload:Record<string,unknown>={requested:j.flow};
    const signal=AbortSignal.timeout(79000);
    const purchases=readPurchases(async (after:string|null)=>{
      if(!creds.sterya_purchase_token||!creds.sterya_purchase_anon)throw Error("configuration");
      const r=await fetch(endpoint,{method:"POST",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(13000)]),
        headers:{"content-type":"application/json",apikey:creds.sterya_purchase_anon,"x-lyvra-purchases-key":creds.sterya_purchase_token},
        body:JSON.stringify({p_business:j.business,p_after:after})});
      if(!r.ok)throw Error("unavailable");
      return await r.json();
    },j.business,j.today).then((rows:unknown)=>{payload.purchases=rows;}).catch(()=>{});
    if (j.flow||j.period) {
      const {data:cfg}=await db.from("integration_connections").select("non_secret_config")
        .eq("unit_id",j.unit).eq("provider","clinicorp").eq("status","connected").single();
      const subscriber=String(cfg?.non_secret_config?.subscriber_id??"").trim();
      const username=Deno.env.get(prefixes[code]+"_USERNAME")?.trim();
      const token=Deno.env.get(prefixes[code]+"_TOKEN")?.trim();
      async function get(name:"list_cash_flow"|"list_summary",from:string,to:string) {
        if(!subscriber||!username||!token||!j.business||blocked)throw Error("paused");
        const url=new URL("https://api.clinicorp.com/rest/v1/financial/"+name);
        url.search=new URLSearchParams({subscriber_id:subscriber,business_id:j.business,from,to}).toString();
        const r=await fetch(url,{headers:{accept:"application/json",authorization:"Basic "+btoa(username+":"+token)},
          signal:AbortSignal.any([signal,AbortSignal.timeout(23000)]),redirect:"error"});
        if(r.status!==200) {
          blocked=true;
          if(r.status===429){
            const header=r.headers.get("retry-after")??"";
            const seconds=/^\d+$/.test(header)?Number(header):Math.ceil((Date.parse(header)-Date.now())/1000);
            retry=Number.isFinite(seconds)?Math.max(1800,Math.min(seconds,604800)):3600;
          }
          throw Error("unavailable");
        }
        if(r.headers.get("link")?.includes('rel="next"'))throw Error("incomplete");
        const raw=await r.text();
        if(raw.length>20_000_000)throw Error("large");
        return JSON.parse(raw);
      }
      if(j.flow)try{
        const first=await get("list_cash_flow",j.today,plus(j.today,6));
        const full=await get("list_cash_flow",j.today,plus(j.today,29));
        payload.flow=forecast(first,full,j.today,j.business);
      }catch{ /* Missing keys tell the database to retain and flag the prior value. */ }
      if(j.period&&!blocked)try{
        payload.costs=classify(await get("list_summary",j.period,j.cutoff),j.business,j.period,j.cutoff);
      }catch{ /* The cash book stays authoritative. */ }
    }
    await purchases;
    const done=await db.rpc("finish_payable_reports",{p_token:j.token,p_data:payload,p_retry:retry});
    return {code,ok:!done.error&&done.data===true,forecast:j.flow?!!payload.flow:null,costs:j.period?!!payload.costs:null,purchases:!!payload.purchases};
  }));
  return reply({results},results.every(r=>r.ok)?200:503);
});
