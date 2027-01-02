// Read-only adapter for a dedicated Playwright page. It never signs in, stores
// credentials, selects a different clinic or changes an account in Clinicorp.
import { readSorocabaExport, reportPeriod } from "./payables-robot.ts";

const origin = "https://sistema.clinicorp.com";
const report = origin + "/reports/financial/accounts-payable";
export const sorocabaTitle = "CLINICORP - CASAL ODONTO SO";
const statuses = { open:"Contas a Pagar", paid:"Pago", all:"Todos" };
// The accessible name may retain the initial value until Listar remounts
// the form. Always verify the current visible value separately.
const statusName = /^Situação(?: (?:Contas a Pagar|Pago|Todos))?$/u;
const filters = [
  ["Fornecedor", "Todos"],
  ["Tipo", "Todas"], ["Classificação", "Todas"], ["Categoria", "Todas"],
];
const maxBytes = 2 * 1024 * 1024;
const busy = new WeakSet();
const daySP = () => new Intl.DateTimeFormat("en-CA", { timeZone:"America/Sao_Paulo" }).format(new Date());
const display = day => day.split("-").reverse().join("/");
const role = (page, name, kind="button", includeHidden=false) =>
  page.getByRole(kind, { name, exact:true, includeHidden });
const text = s => s.normalize("NFC").trim().replace(/\s+/gu, " ");

// Only the deployed server's confirmed Clinicorp title identifies Salto.
// Do not derive the title from a city name, a page or a request.
export function validSaltoTitle(value) {
  return typeof value==="string" && /^CLINICORP - \S/.test(value.trim()) &&
    !/[\p{Cc}\p{Cf}]/u.test(value) &&
    text(value.normalize("NFKC")).toUpperCase()!==sorocabaTitle;
}

class CollectionError extends Error {}
function requireValue(ok, reason) {
  if (!ok) throw new CollectionError(reason);
}

function scope(page, initial=false) {
  const url = page.url();
  if (initial && url==="about:blank") return;
  const current = new URL(url);
  requireValue(current.origin===origin, "wrong_origin");
  requireValue(!/^\/(?:auth|login)(?:\/|$)/.test(current.pathname), "login_required");
  requireValue(initial || url===report, "wrong_origin");
}

async function checkUnit(page, title) {
  const current = await page.title();
  requireValue((title===sorocabaTitle ? text(current) : current.trim())===title, "wrong_unit");
}

async function checkPage(page, title, period, target, allowDefault=false, menuOpen=false) {
  scope(page);
  requireValue(!await role(page, "Entrar").isVisible(), "login_required");
  await checkUnit(page,title);
  // A popup can mark background controls aria-hidden. They still need to be
  // visually present and match every filter while the listbox is expanded.
  requireValue(await role(page,"Contas a Pagar","heading",menuOpen).isVisible(), "report_unavailable");
  requireValue(await role(page,period,"button",menuOpen).isVisible(), "wrong_period");
  let needsSelection = false;
  for (const [label, expected] of [[statusName,target],...filters]) {
    const box = role(page,label,"combobox",menuOpen);
    requireValue(await box.isVisible(), "wrong_filters");
    const current = text(await box.innerText({timeout:2000}));
    if (current===expected) continue;
    requireValue(allowDefault && label===statusName && current===statuses.open, "wrong_filters");
    needsSelection = true;
  }
  scope(page);
  await checkUnit(page,title);
  return needsSelection;
}

async function selectStatus(page, title, period, today, target) {
  const box = role(page,statusName,"combobox");
  const menu = page.getByRole("listbox");
  const timeout = 2500;
  requireValue(await menu.count()===0 && await box.getAttribute("aria-expanded",{timeout})!=="true", "wrong_filters");
  await box.click({timeout});
  await menu.first().waitFor({state:"visible",timeout});
  requireValue(await menu.count()===1, "wrong_filters");
  // A separate supplier menu also offers "Todos". Require an unambiguous
  // relationship between the listbox and the status selector.
  const expanded = role(page,statusName,"combobox",true);
  const linked = await expanded.getAttribute("aria-controls",{timeout}) || await expanded.getAttribute("aria-owns",{timeout});
  requireValue(linked ? await menu.getAttribute("id",{timeout})===linked :
    await role(page,"Situação","listbox").count()===1, "wrong_filters");
  const option = role(menu,target,"option");
  requireValue(await option.count()===1 && await option.isVisible() && await option.isEnabled({timeout}) &&
    text(await option.innerText({timeout}))===target, "wrong_filters");
  requireValue(await checkPage(page,title,period,target,true,true), "wrong_filters");
  await checkClean(page,role(page,"Exportar para XLSX","button",true));
  requireValue(today===daySP(), "invalid_date");
  await option.click({timeout});
  await menu.waitFor({state:"hidden",timeout});
  requireValue(await box.getAttribute("aria-expanded",{timeout})!=="true", "wrong_filters");
  await checkPage(page,title,period,target);
}

// Read only the single public total. Supplier names and other report text
// never leave the page. null means no result yet, -1 means invalid/ambiguous.
async function visibleTotal(page) {
  return page.locator("body").evaluate(body=>{
    const parts = body.innerText.normalize("NFC").split(/(?<!\p{L})total\s+do\s+período(?!\p{L})/iu);
    if (parts.length===1) return null;
    if (parts.length!==2 || /[-−+]\s*R\$[^$]*$/u.test(parts[0])) return -1;
    const value = parts[0].match(/(?:^|\s)R\$\s*((?:0|[1-9]\d*|[1-9]\d{0,2}(?:\.\d{3})+),\d{2})\s*$/u);
    if (!value) return -1;
    const cents = Number(value[1].replace(/[.,]/gu,""));
    return Number.isSafeInteger(cents) ? cents : -1;
  },undefined,{timeout:2000});
}

async function checkClean(page, xlsx) {
  requireValue(!await xlsx.isVisible() && await visibleTotal(page)===null, "report_unavailable");
}

async function readFile(download) {
  const stream = await download.createReadStream();
  requireValue(stream, "download_failed");
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  for await (const chunk of stream) {
    requireValue(chunk instanceof Uint8Array, "invalid_xlsx");
    requireValue(size + chunk.length <= maxBytes, "too_large");
    bytes.set(chunk,size);
    size += chunk.length;
  }
  // Only a transport check. The caller must still validate the entire workbook
  // and its financial semantics before considering any row for reconciliation.
  requireValue(size>22 && bytes[0]===0x50 && bytes[1]===0x4b && bytes[2]===3 && bytes[3]===4,
    "invalid_xlsx");
  return bytes.slice(0,size);
}

async function readDownload(page, download) {
  let timer;
  try {
    requireValue(download.page()===page && new URL(download.url()).origin===origin, "wrong_origin");
    requireValue(/\.xlsx$/i.test(download.suggestedFilename()), "invalid_xlsx");
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(()=>reject(new CollectionError("download_failed")), 30000);
    });
    return await Promise.race([readFile(download), timeout]);
  } finally {
    clearTimeout(timer);
    // Remove the temporary Playwright attachment even when validation fails.
    await download.cancel().catch(()=>{});
    await download.delete();
  }
}

// A full reload can discard the short-lived login. Changing only the filter
// leaves the last total and export visible. Reopen the report through its menu
// and require a clean form before listing the next status.
async function reopenReport(page, title) {
  const timeout = 7000;
  scope(page);
  await checkUnit(page,title);
  await role(page,"Menu").click({timeout});
  await role(page,"Relatórios").click({timeout});
  await role(page,"Relatórios","heading").waitFor({state:"visible",timeout});
  requireValue(page.url()===origin+"/reports", "wrong_origin");
  await checkUnit(page,title);
  const nav = role(page,"Relatórios","navigation");
  const financial = role(nav,"Financeiro");
  const accounts = role(nav,"Contas a Pagar");
  await financial.waitFor({state:"visible",timeout});
  if (await financial.getAttribute("aria-expanded")!=="true" && !await accounts.isVisible()) {
    await financial.click({timeout});
  }
  await accounts.waitFor({state:"visible",timeout});
  requireValue(page.url()===origin+"/reports", "wrong_origin");
  await checkUnit(page,title);
  await accounts.click({timeout});
  await role(page,"Contas a Pagar","heading").waitFor({state:"visible",timeout});
  scope(page);
}

async function collectOne(page, title, today, period, target, expectedTotal, inSession) {
  let failure = "report_unavailable";
  try {
    scope(page,true);
    requireValue(today===daySP(), "invalid_date");
    if (inSession) {
      scope(page);
      if (target!==statuses.open) await reopenReport(page,title);
    } else {
      const response = await page.goto(report,{waitUntil:"domcontentloaded",timeout:30000});
      scope(page);
      requireValue(response?.status()!==401, "login_required");
      requireValue(response?.ok(), "report_unavailable");
    }
    const list = role(page,"Listar");
    const xlsx = role(page,"Exportar para XLSX");
    const login = role(page,"Entrar");
    await list.or(login).first().waitFor({state:"visible",timeout:20000});
    const needsSelection = await checkPage(page,title,period,target,true);
    await checkClean(page,xlsx);
    if (needsSelection) {
      failure = "wrong_filters";
      await selectStatus(page,title,period,today,target);
      failure = "report_unavailable";
      await checkClean(page,xlsx);
    }
    requireValue(today===daySP(), "invalid_date");
    await checkUnit(page,title);
    await list.click({timeout:5000});
    // Listar remounts the form with new IDs. Require both fresh signals before
    // reading values from the new controls and requesting a single export.
    const totalLabel = page.getByText(/(?<!\p{L})total\s+do\s+período(?!\p{L})/iu);
    try {
      await Promise.all([xlsx,totalLabel].map(marker=>
        marker.or(login).first().waitFor({state:"visible",timeout:30000})));
    } catch (err) {
      // A month with no payments can have no export for Pago. An absent
      // button alone proves nothing. Require fresh full and open exports
      // to reconcile every occurrence before accepting this candidate.
      if (err?.name!=="TimeoutError" || target!==statuses.paid || !inSession) throw err;
      await checkPage(page,title,period,target);
      const amount=await visibleTotal(page);
      requireValue((amount===null || amount===0) && !await xlsx.isVisible()
        && await list.isEnabled({timeout:2000}), "report_unavailable");
      requireValue(today===daySP(), "invalid_date");
      return {bytes:null,total:0};
    }
    await checkPage(page,title,period,target);
    const total = await visibleTotal(page);
    requireValue(Number.isSafeInteger(total) && total>=0 &&
      (expectedTotal===undefined || total===expectedTotal), "wrong_total");
    requireValue(today===daySP(), "invalid_date");
    await checkUnit(page,title);
    failure = "download_failed";
    const [download] = await Promise.all([
      page.waitForEvent("download",{timeout:30000}), xlsx.click({timeout:5000}),
    ]);
    const bytes = await readDownload(page,download);
    await checkPage(page,title,period,target);
    requireValue(await visibleTotal(page)===total, "wrong_total");
    requireValue(today===daySP(), "invalid_date");
    return {bytes,total};
  } catch (error) {
    // Never propagate Playwright errors, filenames, page text or report values.
    if (error instanceof CollectionError) throw error;
    try { scope(page); } catch (reason) {
      if (reason instanceof CollectionError) throw reason;
    }
    throw new CollectionError(failure);
  }
}

async function collectSet(page, title, today, keys, inSession=false) {
  requireValue(page && typeof page==="object" && !busy.has(page), "report_unavailable");
  requireValue(today===daySP(), "invalid_date");
  const {from,to} = reportPeriod(today);
  const period = display(from)+" — "+display(to);
  const files = {}, totals = {};
  busy.add(page);
  try {
    for (const key of keys) {
      const expected = key==="all" && totals.open!==undefined ? totals.open+totals.paid : undefined;
      let bytes,total;
      try {
        ({bytes,total}=await collectOne(page,title,today,period,statuses[key],expected,inSession));
      } catch (error) {
        if (error instanceof CollectionError) error.view=key;
        throw error;
      }
      files[key] = bytes;
      totals[key] = total;
    }
    return {files,totals,from,to};
  } finally {
    busy.delete(page);
  }
}

/**
 * Dedicated authorized Playwright page, current month in São Paulo.
 * The caller must validate every workbook and reconcile its rows to the
 * corresponding total in centavos before using the batch.
 * @returns {Promise<{open:Uint8Array,paid:Uint8Array|null,all:Uint8Array,totals:{open:number,paid:number,all:number}}>}
 */
async function collectWorkbooks(page, title, today, inSession) {
  const {files,totals} = await collectSet(page,title,today,["open","paid","all"],inSession);
  return {...files,totals};
}

export function collectSorocabaWorkbooks(page, today=daySP(), {inSession=false}={}) {
  return collectWorkbooks(page,sorocabaTitle,today,inSession);
}

export async function collectSaltoWorkbooks(page, today, title) {
  requireValue(validSaltoTitle(title), "wrong_unit");
  return collectWorkbooks(page,title,today,true);
}

// Compatibility for the single-workbook beta template.
export async function collectSorocabaReport(page, today=daySP()) {
  const {files,from,to} = await collectSet(page,sorocabaTitle,today,["all"]);
  return {bytes:files.all,from,to};
}

// The caller gets a reconciled preview, never the raw workbook or a write.
export async function previewSorocabaReport(page, previous, today=daySP()) {
  const report = await collectSorocabaReport(page,today);
  return readSorocabaExport(previous,report,today);
}
