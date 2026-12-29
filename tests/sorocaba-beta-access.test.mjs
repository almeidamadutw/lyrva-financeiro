import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { spDay } from "../lib/payables.ts";
import * as protocol from "../supabase/functions/_shared/lyvra-hub-protocol.ts";

const token = protocol.flowValue(), secret = protocol.flowValue();
const subject = randomUUID(), session = randomUUID();
const digest = createHash("sha256").update(token).digest("hex");
const today = spDay(), period = today.slice(0, 8) + "01";
const capturedAt = new Date().toISOString();
const bill = { account: "Teste", category: "Exemplo", supplier: null, kind: "fixed", due: today, cents: 500 };
const position = {
  unit: "sorocaba", today, period, enabled: true, latest: "success",
  requestedAt: capturedAt, completedAt: capturedAt, lastSuccess: capturedAt, nextTry: null,
  report: { period, capturedAt, items: [bill], openCents: 500, paidCents: 250,
    totalCents: 750, paidCount: 1, missingSuppliers: 1 },
};
const saltoPosition = { ...position, unit:"salto_de_pirapora" };

// Exercise the Deno handler itself in Node. The Hub and RPC transports stay in memory.
const source = await readFile(new URL("../supabase/functions/lyvra-hub-native/index.ts", import.meta.url), "utf8");
const loadEdge = compileFunction(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, ["exports", "require", "Deno", "fetch"]);

function bridge({ support = true, native = subject, expired = false, revoked = false, error = null, units = ["sorocaba"] } = {}) {
  const calls = [], checks = [];
  const claims = { sub: native, session_id: session, exp: expired ? 1 : Math.floor(Date.now() / 1000) + 600 };
  const accessToken = "test." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".test";
  const rpc = async (name, args) => {
    calls.push([name, args]);
    if (name === "lyvra_hub_read_session") return { data: revoked ? null : protocol.seal(accessToken, secret) };
    if (name === "get_sorocaba_payables_beta") return { data: error ? null : position, error };
    if (name === "get_salto_payables_beta") return { data: error ? null : saltoPosition, error };
    throw Error("RPC inesperada");
  };
  const hub = async (url, init) => {
    checks.push([url.searchParams.get("action"), JSON.parse(init.body)]);
    return Response.json({
      user: { id: randomUUID(), displayName: "Teste", isSupport: support },
      grant: { app: "lyvra", subject, role: support === true ? "membro" : "suporte", units },
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
  };
  let handler;
  loadEdge({}, name => {
    if (name === "node:crypto") return { createHash };
    if (name.startsWith("npm:@supabase/supabase-js@")) return { createClient: () => ({ rpc }) };
    if (name === "../_shared/lyvra-hub-protocol.ts") return protocol;
    throw Error(name);
  }, { serve: fn => { handler = fn; }, env: { get: key => key === "SUPABASE_SERVICE_ROLE_KEY" ? secret : undefined } }, hub);
  const send = (action = "sorocaba-beta") => handler(new Request("https://bridge.invalid", {
    method: "POST", headers: { Authorization: "Bearer " + secret }, body: JSON.stringify({ action, token }),
  }));
  return { send, checks, calls, accessToken };
}

test("a ponte consulta a posição com a sessão nativa validada e não fornece a credencial ao beta", async () => {
  const { send, checks, calls, accessToken } = bridge();
  const response = await send();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await response.json(), { position });
  assert.deepEqual(checks, [["introspect", { token, app: "lyvra" }]]);
  assert.deepEqual(calls.map(([name]) => name), ["lyvra_hub_read_session", "get_sorocaba_payables_beta"]);
  assert.equal(calls[0][1].p_token, digest);
  assert.deepEqual(calls[1][1], { p_subject: subject, p_session: session, p_token: digest });
  assert.deepEqual(await (await send("introspect")).json(), { accessToken, subject, isSupport: true });
});

test("o suporte global consulta apenas o piloto pelo beta e mantém as unidades operacionais", async () => {
  const { send, calls } = bridge({ units: ["salto"] });
  const response = await send();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).position.unit, "sorocaba");
  assert.deepEqual(calls[0][1].p_units, ["salto"]);
  assert.deepEqual(calls[1][1], { p_subject: subject, p_session: session, p_token: digest });
  const ordinary = bridge({ support: false, units: ["salto"] });
  assert.equal((await ordinary.send()).status, 403);
  assert.equal(ordinary.calls.length, 0);
});

test("Salto exige suporte global e sessão nativa atual, sem reutilizar a consulta de Sorocaba", async () => {
  const { send, calls } = bridge();
  const res = await send("salto-beta");
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{position:saltoPosition});
  assert.deepEqual(calls.map(([rpc])=>rpc),["lyvra_hub_read_session","get_salto_payables_beta"]);
  assert.deepEqual(calls[1][1],{p_subject:subject,p_session:session,p_token:digest});
  assert.equal((await send("salto-beta-extra")).status,400);
  for (const fixture of [{ support: false }, { support: "true" }, { support: 1 }, { native: randomUUID() },
    { revoked: true }, { expired: true }]) {
    const b = bridge(fixture);
    assert.equal((await b.send("salto-beta")).status,403);
    assert.ok(!b.calls.some(([name])=>name.startsWith("get_")));
  }
  for (const [code,expected] of [["22023",503],["42501",403]]) {
    const blocked = await bridge({error:{code}}).send("salto-beta");
    assert.equal(blocked.status,expected);
    assert.deepEqual(await blocked.json(),{});
  }
});

test("papel local de suporte, sessão vencida, revogada ou de outra pessoa não liberam contas", async () => {
  for (const fixture of [{ support: false }, { support: "true" }, { support: 1 }, { native: randomUUID() },
    { revoked: true }, { expired: true }]) {
    const { send, calls } = bridge(fixture);
    const response = await send();
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {});
    assert.ok(!calls.some(([name]) => name === "get_sorocaba_payables_beta"));
  }
});

test("a ponte não expõe erros internos do relatório nem usa a sessão como resposta de reserva", async () => {
  for (const [code, expected] of [["22023", 503], ["42501", 403]]) {
    const { send } = bridge({ error: { code, message: "Conteúdo reservado" } });
    const response = await send();
    assert.equal(response.status, expected);
    assert.deepEqual(await response.json(), {});
  }
});

test("a rota exige mesma origem, beta e sessão e só devolve a posição validada de Sorocaba", async t => {
  const { default: worker } = await import(new URL("../dist/server/index.js", import.meta.url).href);
  const origin = "https://lyvrafinanceiro.com.br";
  await worker.fetch(new Request(origin + "/login"), {}, {});
  const original = process.env.HUB_APP_SECRET;
  process.env.HUB_APP_SECRET = secret;
  t.after(() => {
    if (original === undefined) delete process.env.HUB_APP_SECRET;
    else process.env.HUB_APP_SECRET = original;
  });
  const calls = [];
  let reply = { position, accessToken: "privado" };
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([new URL(url).pathname, JSON.parse(init.body)]);
    return Response.json(reply, { status });
  });
  const read = headers => worker.fetch(new Request(origin + "/api/hub/sorocaba", {
    method: "POST", headers: { Origin: origin, Cookie: "__Host-lyvra-hub-embedded-session=" + token,
      "X-Lyvra-Mode": "beta", ...headers },
  }), {}, {});
  assert.equal((await read({ Origin: "https://outra.invalid" })).status, 403);
  assert.equal((await read({ "X-Lyvra-Mode": "" })).status, 403);
  assert.equal((await read({ Cookie: "" })).status, 401);
  assert.deepEqual(calls, []);
  const response = await read();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await response.json(), position);
  assert.deepEqual(calls, [["/functions/v1/lyvra-hub-native", { action: "sorocaba-beta", token }]]);
  const readSalto = headers => worker.fetch(new Request(origin + "/api/hub/salto?unit=sorocaba", {
    method:"POST", headers:{Origin:origin, Cookie:"__Host-lyvra-hub-embedded-session=" + token,
      "X-Lyvra-Mode":"beta",...headers},body:JSON.stringify({unit:"sorocaba",action:"introspect"}),
  }), {}, {});
  assert.equal((await readSalto({Origin:"https://outra.invalid"})).status,403);
  assert.equal((await readSalto({"X-Lyvra-Mode":""})).status,403);
  assert.equal((await readSalto({Cookie:""})).status,401);
  assert.equal(calls.length,1);
  assert.equal((await readSalto()).status,503);
  reply = {position:saltoPosition,accessToken:"privado"};
  assert.equal((await read()).status,503);
  const salto = await readSalto();
  assert.equal(salto.status,200);
  assert.match(salto.headers.get("cache-control"),/no-store/);
  assert.deepEqual(await salto.json(),saltoPosition);
  assert.deepEqual(calls.at(-1),["/functions/v1/lyvra-hub-native",{action:"salto-beta",token}]);
  reply = {position:{ ...saltoPosition, enabled:false, latest:"disabled", report:null,
    lastSuccess:null, requestedAt:null, completedAt:null }};
  assert.deepEqual(await (await readSalto()).json(),reply.position);
  for (const invalid of [
    { unit: "salto" }, { period: "2001-01-01" },
    { report: { ...position.report, items: [{ ...bill, taxId: "privado" }] } },
    { report: { ...position.report, items: [{ ...bill, due: "2001-01-09" }] } },
    { report: { ...position.report, missingSuppliers: 0 } },
    { report: { ...position.report, totalCents: 751 } },
    { report: { ...position.report, openCents: 501, totalCents: 751 } },
  ]) {
    reply = { position: { ...position, ...invalid } };
    const response = await read();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {});
    reply = {position:{...saltoPosition,...invalid}};
    assert.equal((await readSalto()).status,503);
  }
  reply = { position };
  for (status of [403, 503]) {
    const invalid = await read();
    assert.equal(invalid.status, status);
    assert.deepEqual(await invalid.json(), {});
  }
});
