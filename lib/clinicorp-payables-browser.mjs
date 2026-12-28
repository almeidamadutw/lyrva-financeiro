// Read-only adapter for a dedicated Playwright page. It never signs in, stores
// credentials, selects a different clinic or changes an account in Clinicorp.
import { readSorocabaExport, reportPeriod } from "./payables-robot.ts";

const origin = "https://sistema.clinicorp.com";
const report = origin + "/reports/financial/accounts-payable";
const title = "CLINICORP - CASAL ODONTO SO";
// The session must include paid and cancelled titles. Do not switch a clinic
// or guess a new dropdown option if the accessible controls change.
const filters = [
  ["Situação", "Todos"], ["Fornecedor", "Todos"],
  ["Tipo", "Todas"], ["Classificação", "Todas"], ["Categoria", "Todas"],
];
const maxBytes = 2 * 1024 * 1024;
const busy = new WeakSet();
const daySP = () => new Intl.DateTimeFormat("en-CA", { timeZone:"America/Sao_Paulo" }).format(new Date());
const display = day => day.split("-").reverse().join("/");
const role = (page, name, kind="button") => page.getByRole(kind, { name, exact:true });
const text = s => s.normalize("NFC").trim().replace(/\s+/gu, " ");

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

async function checkPage(page, period, allowDefault=false) {
  scope(page);
  requireValue(!await role(page, "Entrar").isVisible(), "login_required");
  requireValue(text(await page.title())===title, "wrong_unit");
  requireValue(await role(page,"Contas a Pagar","heading").isVisible(), "report_unavailable");
  requireValue(await role(page,period).isVisible(), "wrong_period");
  let needsAll = false;
  for (const [label, expected] of filters) {
    const box = role(page,label,"combobox");
    requireValue(await box.isVisible(), "wrong_filters");
    const current = text(await box.innerText({timeout:2000}));
    if (allowDefault && label==="Situação" && current==="Contas a Pagar") needsAll = true;
    else requireValue(current===expected, "wrong_filters");
  }
  scope(page);
  requireValue(text(await page.title())===title, "wrong_unit");
  return needsAll;
}

async function selectAllStatuses(page, period, today) {
  const box = role(page,"Situação","combobox");
  const menu = page.getByRole("listbox");
  const timeout = 2500;
  requireValue(await menu.count()===0 && await box.getAttribute("aria-expanded",{timeout})!=="true", "wrong_filters");
  await box.click({timeout});
  await menu.first().waitFor({state:"visible",timeout});
  requireValue(await menu.count()===1, "wrong_filters");
  // A separate supplier menu may also offer "Todos". Only trust an explicit
  // accessibility relationship with Situação or an exact accessible name.
  const linked = await box.getAttribute("aria-controls",{timeout}) || await box.getAttribute("aria-owns",{timeout});
  requireValue(linked ? await menu.getAttribute("id",{timeout})===linked :
    await role(page,"Situação","listbox").count()===1, "wrong_filters");
  const option = role(menu,"Todos","option");
  requireValue(await option.count()===1 && await option.isVisible() && await option.isEnabled({timeout}) &&
    text(await option.innerText({timeout}))==="Todos", "wrong_filters");
  requireValue(await checkPage(page,period,true), "wrong_filters");
  requireValue(today===daySP(), "invalid_date");
  await option.click({timeout});
  await menu.waitFor({state:"hidden",timeout});
  requireValue(await box.getAttribute("aria-expanded",{timeout})!=="true", "wrong_filters");
  await checkPage(page,period);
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

/**
 * @param {object} page A Playwright Page supplied by the authorized runner.
 * @param {string} today Current local date in São Paulo, YYYY-MM-DD.
 * @returns {Promise<{bytes:Uint8Array,from:string,to:string}>}
 */
export async function collectSorocabaReport(page, today=daySP()) {
  requireValue(page && typeof page==="object" && !busy.has(page), "report_unavailable");
  requireValue(today===daySP(), "invalid_date");
  const {from,to} = reportPeriod(today);
  const period = display(from)+" — "+display(to);
  busy.add(page);
  let failure = "report_unavailable";
  try {
    scope(page,true);
    const response = await page.goto(report,{waitUntil:"domcontentloaded",timeout:30000});
    scope(page);
    requireValue(response?.status()!==401, "login_required");
    requireValue(response?.ok(), "report_unavailable");
    const list = role(page,"Listar");
    const xlsx = role(page,"Exportar para XLSX");
    const login = role(page,"Entrar");
    await list.or(login).first().waitFor({state:"visible",timeout:20000});
    const needsAll = await checkPage(page,period,true);
    requireValue(!await xlsx.isVisible(), "report_unavailable");
    if (needsAll) {
      failure = "wrong_filters";
      await selectAllStatuses(page,period,today);
      failure = "report_unavailable";
      requireValue(!await xlsx.isVisible(), "report_unavailable");
    }
    requireValue(today===daySP(), "invalid_date");
    await list.click({timeout:5000});
    await xlsx.or(login).first().waitFor({state:"visible",timeout:30000});
    await checkPage(page,period);
    requireValue(today===daySP(), "invalid_date");
    failure = "download_failed";
    const [download] = await Promise.all([
      page.waitForEvent("download",{timeout:30000}), xlsx.click({timeout:5000}),
    ]);
    const bytes = await readDownload(page,download);
    await checkPage(page,period);
    requireValue(today===daySP(), "invalid_date");
    return {bytes,from,to};
  } catch (error) {
    // Never propagate Playwright errors, filenames, page text or report values.
    if (error instanceof CollectionError) throw error;
    try { scope(page); } catch (reason) {
      if (reason instanceof CollectionError) throw reason;
    }
    throw new CollectionError(failure);
  } finally {
    busy.delete(page);
  }
}

// The caller gets a reconciled preview, never the raw workbook or a write.
export async function previewSorocabaReport(page, previous, today=daySP()) {
  const report = await collectSorocabaReport(page,today);
  return readSorocabaExport(previous,report,today);
}
