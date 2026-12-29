// Only a local Next server and synthetic data. No requests to a live Hub or Clinicorp.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spDay } from "../lib/payables.ts";

const qa = createRequire(process.env.LYVRA_BROWSER_QA ? resolve(process.env.LYVRA_BROWSER_QA, "package.json") : import.meta.url);
const { chromium } = qa("playwright");
const binary = (await import(pathToFileURL(qa.resolve("@sparticuz/chromium")).href)).default;
const port = Number(process.env.LYVRA_PORT || 3164);
const origin = "http://127.0.0.1:" + port;
const today = spDay(), period = today.slice(0, 8) + "01", stamp = new Date().toISOString();
const first = { account: "Avaliação de equipamentos", category: "Serviços", due: today, kind: "fixed", supplier: null, cents: 41200 };
const second = { ...first, account: "Pedido de materiais", category: "Materiais", supplier: "Fornecedor exemplo", cents: 12510 };
const report = { items: [first, first, second], openCents: 94910, paidCents: 5000, paidCount: 1, totalCents: 99910,
  missingSuppliers: 2, period, capturedAt: stamp };
const data = { unit: "sorocaba", today, period, enabled: true, latest: "success", requestedAt: stamp, completedAt: stamp,
  lastSuccess: stamp, nextTry: null, report };
const browser = await chromium.launch({ executablePath: await binary.executablePath(), args: ["--disable-gpu", "--disable-dev-shm-usage"] });
const page = await browser.newPage({ viewport: { width: 1370, height: 925 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo", serviceWorkers: "block" });
const failures = [], calls = [];
let status = 200;
page.setDefaultTimeout(12000);
page.on("pageerror", e => failures.push(e.message));
const button = name => page.getByRole("button", { name, exact: true }).first();
const label = name => page.getByLabel(name, { exact: true }).first();
const list = page.getByRole("list", { name: "Contas em aberto de Sorocaba" });
const summary = page.locator("section").filter({ has: button("Atualizar leitura") }).filter({ has: page.locator("dl") }).last();
const incomplete = page.getByRole("heading", { name: "Cadastro incompleto", exact: true });
const size = async n => {
  await list.waitFor();
  assert.equal(await list.getByRole("listitem").count(), n);
};
const refresh = async () => {
  const response = page.waitForResponse(origin + "/api/hub/sorocaba");
  await button("Atualizar leitura").click();
  await response;
  await button("Atualizar leitura").waitFor();
};
const automaticRetry = /robô vai tentar de novo automaticamente/;
async function selectUnit(name) {
  await label("Selecionar unidade").click();
  await page.getByRole("option", { name, exact: true }).click();
}
try {
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/hub/session") return route.fulfill({ json: { beta: true } });
    if (url.pathname === "/painel" && url.searchParams.get("beta") === "1") {
      const response = await route.fetch({ headers: { ...req.headers(), cookie: "__Host-lyvra-hub-embedded-session=" + "A".repeat(43),
        "sec-fetch-dest": "iframe" }, maxRedirects: 0 });
      return route.fulfill({ response });
    }
    if (url.pathname === "/api/hub/sorocaba") {
      calls.push([req.method(), req.headers()["x-lyvra-mode"], req.postData()]);
      return route.fulfill({ status, json: status === 200 ? data : {} });
    }
    if (url.pathname.startsWith("/api/")) { failures.push(url.pathname); return route.abort(); }
    return route.continue();
  });
  await page.goto(origin + "/painel?beta=1", { waitUntil: "domcontentloaded" });
  await page.getByText("Contas a pagar", { exact: true }).first().click();
  await size(3);
  await summary.getByText(/2 contas sem fornecedor.*824,00.*total em aberto já inclui/).waitFor();
  assert.equal(await incomplete.count(), 1);
  await summary.getByText(/Clinicorp.*campo Fornecedor.*impostos/).waitFor();
  assert.equal(await button("Sincronizar agora").count(), 0);
  assert.equal(await button("Baixar Excel").count(), 0);
  assert.equal(await page.locator("input[type=file]").count(), 0);
  for (const width of [1370, 880, 350]) {
    await page.setViewportSize({ width, height: 925 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Overflow at " + width);
    if (process.env.LYVRA_QA_SHOTS) await page.screenshot({ path: resolve(process.env.LYVRA_QA_SHOTS, "position-" + width + ".png"), fullPage: true });
  }
  await label("Buscar nas contas").fill("materiais");
  await label("Fornecedor").selectOption("name:Fornecedor exemplo");
  await label("Vencimento").selectOption("late");
  await page.getByText(/Nenhuma conta corresponde/).waitFor();
  await button("Ver sem fornecedor").click();
  await size(2);
  assert.equal(await page.locator("h3:focus").innerText(), "Contas em aberto por vencimento");
  assert.equal(await label("Buscar nas contas").inputValue(), "");
  assert.equal(await label("Vencimento").inputValue(), "all");
  assert.equal(await label("Fornecedor").inputValue(), "missing");
  assert.doesNotMatch(await list.innerText(), /Fornecedor exemplo/);
  await label("Buscar nas contas").fill("avaliacao");
  await size(2);
  await button("Ver sem fornecedor").click();
  await button("Ver todas").click();
  await size(3);
  await label("Fornecedor").selectOption("name:Fornecedor exemplo");
  await size(1);
  await label("Vencimento").selectOption("late");
  await page.getByText(/Nenhuma conta corresponde/).waitFor();
  await button("Limpar filtros").click();
  await size(3);
  await page.setViewportSize({ width: 1370, height: 925 });
  data.report = { ...report, capturedAt: new Date(Date.now() - 121 * 60_000).toISOString() };
  await refresh();
  await page.getByText(/leitura está atrasada.*desatualizada/).waitFor();
  assert.match(await summary.innerText(), automaticRetry);
  data.report = report;
  data.latest = "queued";
  data.requestedAt = new Date(Date.now() - 9 * 60_000).toISOString();
  await refresh();
  await page.getByText(/coleta ficou sem confirmação.*desatualizada/).waitFor();
  assert.match(await summary.innerText(), automaticRetry);
  data.latest = "running";
  await refresh();
  assert.doesNotMatch(await summary.innerText(), automaticRetry);
  data.requestedAt = stamp;
  for (const latest of ["timeout", "unavailable", "collection_failed"]) {
    data.latest = latest;
    await refresh();
    assert.match(await summary.innerText(), automaticRetry);
    await size(3);
  }
  // Even an inconsistent enabled flag must not imply automatic login after an access block.
  for (const latest of ["success", "timeout", "disabled", "login_required", "authentication_failed", "challenge", "credentials_missing", "wrong_unit"]) {
    data.latest = latest;
    data.enabled = !["success", "timeout"].includes(latest);
    await refresh();
    await page.getByText(/Coleta automática pausada.*desatualizada/).waitFor();
    const text = await summary.innerText();
    assert.doesNotMatch(text, automaticRetry);
    assert.doesNotMatch(text, /coleta é agendada/);
    if (latest === "wrong_unit") assert.match(text, /Confira a unidade/);
    if (latest === "challenge") assert.match(text, /Confira o acesso/);
    await incomplete.waitFor();
  }
  data.enabled = true;
  data.latest = "success";
  await button("Ver sem fornecedor").click();
  // Tab visibility reloads the saved snapshot without asking the worker to run.
  data.report = { ...report, items: [first, second], openCents: 53710, paidCents: 46200, paidCount: 2,
    missingSuppliers: 1, capturedAt: new Date().toISOString() };
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await summary.getByText(/1 conta sem fornecedor.*412,00/).waitFor();
  assert.equal(await page.getByText(/posição pode estar desatualizada/).count(), 0);
  assert.doesNotMatch(await summary.innerText(), automaticRetry);
  await size(1);
  assert.match(await list.innerText(), /Avaliação de equipamentos/);
  await label("Buscar nas contas").fill("avaliacao");
  data.report = { ...report, items: [second], openCents: 12510, paidCents: 87400, paidCount: 3,
    missingSuppliers: 0, capturedAt: new Date().toISOString() };
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText(/Todas as contas em aberto têm fornecedor/).waitFor();
  assert.equal(await incomplete.count(), 0);
  assert.equal(await button("Ver sem fornecedor").count(), 0);
  assert.equal(await label("Fornecedor").inputValue(), "");
  assert.equal(await label("Buscar nas contas").inputValue(), "");
  await size(1);
  assert.match(await list.innerText(), /Pedido de materiais/);
  assert.doesNotMatch(await list.innerText(), /Avaliação de equipamentos/);
  assert.match(await summary.locator("dl").innerText(), /Em aberto.*125,10.*1 conta.*Pagas.*874,00.*3 contas.*999,10.*4 contas/s);
  data.report = report;
  data.latest = "wrong_total";
  await refresh();
  await page.getByText(/última coleta falhou/).waitFor();
  await incomplete.waitFor();
  await size(3);
  data.report = null;
  await refresh();
  await page.getByText(/Ainda não há relatório/).waitFor();
  assert.equal(await list.count(), 0);
  assert.equal(await incomplete.count(), 0);
  data.report = report;
  data.latest = "success";
  await refresh();
  await size(3);
  status = 403;
  await refresh();
  await page.getByText(/Acesso indisponível/).waitFor();
  assert.equal(await list.count(), 0);
  assert.equal(await incomplete.count(), 0);
  status = 200;
  await button("Simulação").click();
  await button("Sincronizar agora").waitFor();
  assert.equal(await list.count(), 0);
  await page.getByText("Automações", { exact: true }).first().click();
  await size(3);
  const before = calls.length;
  await selectUnit("Salto de Pirapora");
  await button("Abrir Sorocaba").waitFor();
  assert.equal(await list.count(), 0);
  assert.equal(calls.length, before);
  await button("Abrir Sorocaba").click();
  await size(3);
  await button("Simulação").click();
  await button("Ver contas em aberto").click();
  await button("Sincronizar agora").waitFor();
  assert.equal(await list.count(), 0);
  assert.deepEqual(calls, calls.map(() => ["POST", "beta", null]));
  assert.deepEqual(failures, []);
  console.log("OK · visão beta do mês, filtros, totais, escopo, acesso, estados e simulação em Chromium");
} catch (error) {
  console.error(failures, (await page.locator("body").innerText()).slice(-750));
  throw error;
} finally {
  await browser.close();
}
