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
const size = async n => {
  await list.waitFor();
  assert.equal(await list.getByRole("listitem").count(), n);
};
const refresh = () => button("Atualizar leitura").click();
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
  await page.getByText(/2 contas sem fornecedor.*824,00/).waitFor();
  assert.equal(await button("Sincronizar agora").count(), 0);
  assert.equal(await button("Baixar Excel").count(), 0);
  assert.equal(await page.locator("input[type=file]").count(), 0);
  for (const width of [1370, 880, 350]) {
    await page.setViewportSize({ width, height: 925 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Overflow at " + width);
    if (process.env.LYVRA_QA_SHOTS) await page.screenshot({ path: resolve(process.env.LYVRA_QA_SHOTS, "position-" + width + ".png"), fullPage: true });
  }
  await button("Ver sem fornecedor").click();
  await size(2);
  assert.doesNotMatch(await list.innerText(), /Fornecedor exemplo/);
  await label("Buscar nas contas").fill("avaliacao");
  await size(2);
  await button("Ver todas").click();
  await size(3);
  await label("Fornecedor").selectOption("name:Fornecedor exemplo");
  await size(1);
  await label("Vencimento").selectOption("late");
  await page.getByText(/Nenhuma conta corresponde/).waitFor();
  await button("Limpar filtros").click();
  await size(3);
  await page.setViewportSize({ width: 1370, height: 925 });
  data.latest = "wrong_total";
  await refresh();
  await page.getByText(/última coleta falhou/).waitFor();
  await size(3);
  data.report = null;
  await refresh();
  await page.getByText(/Ainda não há relatório/).waitFor();
  assert.equal(await list.count(), 0);
  data.report = report;
  data.latest = "success";
  await refresh();
  await size(3);
  status = 403;
  await refresh();
  await page.getByText(/Acesso indisponível/).waitFor();
  assert.equal(await list.count(), 0);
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
