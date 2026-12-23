import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { parseReport } from "./report.mjs";

type Job = {unit:number;business:string;token:string;start:string;end:string};
const reply = (body: unknown, status = 200) => Response.json(body, {status,headers:{"cache-control":"no-store"}});
const prefixes = {sorocaba:"CLINICORP_SOROCABA",salto_de_pirapora:"CLINICORP_SALTO"} as const;
Deno.serve(async req => {
  if (req.method!=="POST" || !req.headers.get("x-lyvra-cron-key")) return reply({ok:false},401);
  const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {auth:{persistSession:false,autoRefreshToken:false}});
  const {data:secret}=await admin.from("system_secrets").select("secret").eq("key","clinicorp_auto_sync_key").maybeSingle();
  if(!secret?.secret||secret.secret!==req.headers.get("x-lyvra-cron-key"))return reply({ok:false},403);

  const results=await Promise.all((Object.keys(prefixes) as (keyof typeof prefixes)[]).map(async code=>{
    const {data,error}=await admin.rpc("claim_month_book",{p_unit_code:code});
    if(error||!data)return {code,ok:!error,status:error?"claim":"idle"};
    const job=data as Job;
    let status="config",retry=1800;
    const finish=(report:unknown,problem:string|null)=>admin.rpc("finish_month_book",{
      p_token:job.token,p_start:job.start,p_payload:report,p_error:problem,p_retry:retry,
    });
    try {
      const {data:connection}=await admin.from("integration_connections").select("non_secret_config")
        .eq("unit_id",job.unit).eq("provider","clinicorp").eq("status","connected").single();
      const subscriber=String(connection?.non_secret_config?.subscriber_id??"").trim();
      const username=Deno.env.get(prefixes[code]+"_USERNAME")?.trim();
      const key=Deno.env.get(prefixes[code]+"_TOKEN")?.trim();
      if(!subscriber||!username||!key||!job.business) throw new Error();
      async function get(endpoint:"list_summary"|"list_cash_flow"){
        status="request";
        const url=new URL("https://api.clinicorp.com/rest/v1/financial/"+endpoint);
        url.search=new URLSearchParams({subscriber_id:subscriber,business_id:job.business,from:job.start,to:job.end}).toString();
        const response=await fetch(url,{headers:{accept:"application/json",authorization:"Basic "+btoa(username+":"+key)},
          signal:AbortSignal.timeout(22000),redirect:"error"});
        if(response.status!==200){
          status="http_"+response.status;
          const header=response.headers.get("retry-after")??"";
          const delay=/^\d+$/.test(header)?Number(header):Math.ceil((Date.parse(header)-Date.now())/1000);
          if(response.status===429)retry=Number.isFinite(delay)?Math.min(604800,Math.max(600,delay)):3600;
          throw new Error();
        }
        status="incomplete";
        if(response.headers.get("link")?.includes('rel="next"')) throw new Error();
        const raw=await response.text();
        if(raw.length>20000000) throw new Error();
        return JSON.parse(raw);
      }
      const summary=await get("list_summary");
      const flow=await get("list_cash_flow");
      status="validation";
      const report=parseReport(summary,flow,{...job,allowIncomeReview:true});
      status="database";
      const result=await finish(report,null);
      if(result.error||result.data!==true)throw new Error();
      return {code,ok:true,period:job.start};
    } catch(error){
      // Never log raw provider data, headers, account numbers or individual transactions.
      if(status==="validation" && error instanceof Error && /^[a-z_]{2,22}$/.test(error.message))status=error.message;
      await finish(null,status);
      return {code,ok:false,status,period:job.start};
    }
  }));
  return reply({results}, results.every(item=>item.ok)?200:503);
});
