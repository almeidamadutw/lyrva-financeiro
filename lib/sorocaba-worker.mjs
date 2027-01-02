// Node only. No browser session, workbook or secret crosses over to the UI.
import { collectSaltoWorkbooks, collectSorocabaWorkbooks, sorocabaTitle, validSaltoTitle } from "./clinicorp-payables-browser.mjs";
import { parseClinicorpPosition } from "./clinicorp-payables-xlsx.ts";
import { spDay } from "./payables.ts";

const site = "https://sistema.clinicorp.com";
const report = site + "/reports/financial/accounts-payable";
const secret = /^[0-9a-f]{64}$/;
const failures = new Set(["login_required","wrong_unit","authentication_failed","challenge",
  "wrong_total","invalid_report","timeout","unavailable"]);
const errorCode = err => failures.has(err?.message) ? err.message : "collection_failed";
const fail = message => { throw new Error(message); };

function assertLogin(page) {
  const url = new URL(page.url());
  if (url.origin !== site || url.pathname !== "/auth/login" ||
    url.searchParams.get("from") !== "/reports/financial/accounts-payable" ||
    url.username || url.password) fail("login_required");
}

// One sign-in, on the fixed, verified origin, with a dedicated read-only
// account. Never retry a password, handle a challenge or reuse a staff session.
async function signIn(page, account, title) {
  await page.goto(report,{waitUntil:"domcontentloaded",timeout:30000});
  const challenge = page.locator('iframe[src*="captcha" i], input[autocomplete="one-time-code"], [data-sitekey]').first();
  const enter = page.getByRole("button",{name:"Entrar",exact:true});
  await enter.or(challenge).first().waitFor({state:"visible",timeout:20000}).catch(()=>fail("login_required"));
  if (await challenge.isVisible()) fail("challenge");
  assertLogin(page);
  const user = page.getByLabel("Usuário",{exact:true}).or(page.getByPlaceholder("Usuário",{exact:true}));
  const password = page.locator('input[type="password"]:visible');
  if (await user.count()!==1 || await password.count()!==1 || !await user.isVisible()) fail("login_required");
  await user.fill(account.user,{timeout:4000});
  assertLogin(page);
  await password.fill(account.password,{timeout:4000});
  assertLogin(page);
  try {
    await enter.click({timeout:6000});
    const list = page.getByRole("button",{name:"Listar",exact:true});
    await list.or(challenge).first().waitFor({state:"visible",timeout:30000});
  } catch {
    fail("authentication_failed");
  }
  if (await challenge.isVisible()) fail("challenge");
  if (page.url()!==report) fail("authentication_failed");
  if ((await page.title()).trim()!==title) fail("wrong_unit");
}

export function signInSorocaba(page, account) {
  return signIn(page,account,sorocabaTitle);
}

// These packages are traced only into the Node route. Never include Chromium
// in client builds or the local Cloudflare preview.
// Classify failures before authentication. Never persist a stack, URL or
// the browser process environment in a diagnostic.
export function runtimeFailure(stage, error) {
  const msg=String(error?.message ?? "");
  if (error?.code==="ENOSPC") return "disk";
  if (error?.code==="EACCES") return "permission";
  if (error?.code==="ETXTBSY") return "extract_busy";
  if (/shared libraries|cannot open shared object|libnss|libnspr|GLIBC_/i.test(msg)) return "libraries";
  if (/ENOEXEC|exec format|cannot execute binary/i.test(msg)) return "architecture";
  if (/no such file|does not exist|ENOENT/i.test(msg)) return "files";
  if (/SIGKILL|out of memory/i.test(msg)) return "memory";
  if (/zygote|fork|pthread_create|resource temporarily unavailable/i.test(msg)) return "process";
  if (/SIGTRAP|SIGSEGV|SIGABRT/i.test(msg)) return "crash";
  if (/timeout/i.test(msg)) return "timeout";
  return ["driver","package","extract","launch","page"].includes(stage) ? stage : "runtime";
}

export async function launchWorkerBrowser() {
  const load = name => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ /* @vite-ignore */ name);
  let stage="driver";
  try {
    const {chromium}=await load("playwright-core");
    stage="package";
    const {default:binary}=await load("@sparticuz/chromium");
    stage="extract";
    const executablePath=await binary.executablePath();
    const tmp=process.env.TMPDIR || "/tmp";
    const env={HOME:tmp,TMPDIR:tmp,XDG_CONFIG_HOME:tmp,XDG_CACHE_HOME:tmp};
    for (const key of ["PATH","LD_LIBRARY_PATH","FONTCONFIG_PATH","LANG"]) {
      if (process.env[key]) env[key]=process.env[key];
    }
    stage="launch";
    const launch=()=>chromium.launch({executablePath,env,headless:true,timeout:20000,
      args:["--no-zygote","--single-process","--disable-dev-shm-usage","--disable-gpu",
        "--disable-background-networking","--disable-breakpad","--no-first-run"]});
    // The short retry is only for binary extraction, before any credentials.
    try { return await launch(); }
    catch (err) {
      if (err?.code!=="ETXTBSY") throw err;
      await new Promise(resolve => setTimeout(resolve,1000));
      return await launch();
    }
  } catch (err) {
    throw Object.assign(new Error("unavailable"),{stage:runtimeFailure(stage,err)});
  }
}

async function validateDownloads(files, day) {
  let data;
  try { data = await parseClinicorpPosition(files, day); }
  catch (error) {
    const failure = new Error("invalid_report");
    if (typeof error?.validationStage==="string" && /^(all|paid|open)_[a-z_]{1,24}$/.test(error.validationStage))
      Object.defineProperty(failure,"validationStage",{value:error.validationStage});
    throw failure;
  }
  if (data.openCents !== files.totals?.open || data.paidCents !== files.totals?.paid ||
    data.totalCents !== files.totals?.all) fail("wrong_total");
  return data;
}

export { validateDownloads as validateSorocabaDownloads };

export function runSorocabaBatch(account, day, launch = launchWorkerBrowser) {
  return runBatch(account,day,launch,sorocabaTitle, page=>collectSorocabaWorkbooks(page,day,{inSession:true}));
}

export async function runSaltoBatch(account, day, launch = launchWorkerBrowser) {
  if (!validSaltoTitle(account?.title)) return {error:"wrong_unit"};
  const title = account.title.trim();
  return runBatch(account,day,launch,title, page=>collectSaltoWorkbooks(page,day,title));
}

async function runBatch(account, day, launch, title, collect) {
  let browser, timer, timedOut=false;
  const task = async () => {
    browser = await launch();
    if (timedOut) { await browser.close(); fail("timeout"); }
    const page = await browser.newPage({
      locale:"pt-BR",timezoneId:"America/Sao_Paulo",serviceWorkers:"block",acceptDownloads:true,
    });
    await signIn(page,account,title);
    const files = await collect(page);
    return validateDownloads(files,day);
  };
  try {
    const timeout = new Promise((_,reject) => {
      timer = setTimeout(()=>{ timedOut=true; reject(new Error("timeout")); },155000);
    });
    return await Promise.race([task(),timeout]);
  } catch (err) {
    // Browser errors can contain selectors, report text and form values.
    const result={error:errorCode(err)};
    const view=["open","paid","all"].find(key=>key===err?.view);
    const reason=["report_unavailable","wrong_period","wrong_filters","wrong_total","download_failed",
      "invalid_xlsx","too_large","wrong_unit","invalid_date","login_required"].find(key=>key===err?.message);
    // Keep diagnostics out of the RPC payload, snapshots and logs.
    if (view && reason) Object.defineProperty(result,"stage",{value:view+"_"+reason});
    if (result.error==="invalid_report" && err?.validationStage)
      Object.defineProperty(result,"stage",{value:"xlsx_"+err.validationStage});
    return result;
  } finally {
    clearTimeout(timer);
    if (browser) await browser.close().catch(()=>{});
  }
}

// Exercise the installed runtime on a blank page. A diagnostic never passes
// an account to Chromium, navigates to Clinicorp or publishes a position.
export async function checkWorkerRuntime() {
  const browser = await launchWorkerBrowser();
  try {
    const page = await browser.newPage({ offline:true,serviceWorkers:"block" });
    return page.url()==="about:blank";
  } finally {
    await browser.close();
  }
}

// Routes select one of these fixed pairs. Their account fields and RPCs
// are never inferred from a request, a returned claim, or another clinic.
const sorocaba = {
  claim:"claim_sorocaba_xlsx", finish:"finish_sorocaba_xlsx",
  account:env=>({
    user:env.LYVRA_SOROCABA_XLSX_USER?.trim(),
    password:env.LYVRA_SOROCABA_XLSX_PASSWORD,
  }),
};
const salto = {
  claim:"claim_salto_xlsx", finish:"finish_salto_xlsx",
  account:env=>({
    user:env.LYVRA_SALTO_XLSX_USER?.trim(),
    password:env.LYVRA_SALTO_XLSX_PASSWORD,
    title:env.LYVRA_SALTO_XLSX_TITLE?.trim(),
  }),
};

/** @param {((code:string)=>void) | null} [diagnostic] */
export function handleSorocabaJob(authorization, rpc, env, run = runSorocabaBatch, probe = checkWorkerRuntime, diagnostic = null) {
  return handleJob(sorocaba,authorization,rpc,env,run,probe,diagnostic);
}

/** @param {((code:string)=>void) | null} [diagnostic] */
export function handleSaltoJob(authorization, rpc, env, run = runSaltoBatch, probe = checkWorkerRuntime, diagnostic = null) {
  return handleJob(salto,authorization,rpc,env,run,probe,diagnostic);
}

// Only the dispatcher can start a run. Never accept a caller-selected URL,
// month, clinic, file, credential or result. A claim is exchanged for a
// different, single-use, short-lived ticket by Postgres.
async function handleJob(unit,authorization,rpc,env,run,probe,diagnostic) {
  const started = performance.now();
  if (env.VERCEL_ENV!=="production") return 404;
  const match = /^Bearer ([a-f0-9]{64})$/.exec(authorization ?? "");
  if (!match) return 401;
  try {
    const claim = await rpc(unit.claim,{p_token:match[1]});
    if (!claim || !secret.test(claim.ticket) || typeof claim.day!=="string") return 403;
    const account = unit.account(env);
    const invalidTitle = unit===salto && !validSaltoTitle(account.title);
    const configured = account.user && account.password && !invalidTitle;
    if (claim.probe === true) {
      const ready = await probe().catch(err=>{
        diagnostic?.(err?.stage || runtimeFailure("page",err));
        return false;
      });
      const state = ready ? (configured ? "ready" : "credentials_missing") : "unavailable";
      const accepted = await rpc(unit.finish,{p_ticket:claim.ticket,p_result:{probe:state}});
      return accepted === true ? 204 : 409;
    }
    if (claim.probe !== undefined && claim.probe !== false) return 403;
    let result;
    if (claim.day !== spDay()) result={error:"timeout"};
    else if (!configured) result={error:invalidTitle && account.title ? "wrong_unit" : "credentials_missing"};
    else {
      try { result = await run(account,claim.day); }
      catch { result = {error:"collection_failed"}; }
      if (spDay()!==claim.day) result={error:"timeout"};
    }
    // A short database outage after collection should not require another
    // browser or login. Only repeat the exact same single-use finish ticket.
    if (result.error && result.stage) diagnostic?.(result.stage);
    const args = {p_ticket:claim.ticket,p_result:result};
    let saved;
    for (const wait of [1000,4000,0]) {
      try {
        saved = await rpc(unit.finish,args);
        break;
      } catch (error) {
        const transient = [502,503,504].includes(error?.status) || error?.name==="TimeoutError" ||
          ["ECONNRESET","ETIMEDOUT","UND_ERR_CONNECT_TIMEOUT","UND_ERR_SOCKET"].includes(error?.cause?.code);
        // Leave 12 seconds for the request and 5 for shutdown before the route limit.
        if (!wait || !transient || performance.now()-started+wait>173000) throw error;
        await new Promise(resolve=>setTimeout(resolve,wait));
        if (performance.now()-started>173000) throw error;
      }
    }
    if (saved !== true) return 409;
    return result.error ? 424 : 204;
  } catch { return 503; }
}
