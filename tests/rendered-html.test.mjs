import assert from "node:assert/strict";
import test from "node:test";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

test("renders development preview metadata", async (t) => {
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === "/rest/v1/rpc/lyvra_hub_only") return Promise.resolve(Response.json(false));
    return realFetch(input, options);
  });
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/html\b/i,
  );
  assert.match(await response.text(), developmentPreviewMeta);
});

test("redirects unauthenticated LYVRA visitors after enabling Hub sign-in", async (t) => {
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === "/rest/v1/rpc/lyvra_hub_only") return Promise.resolve(Response.json(true));
    return realFetch(input, options);
  });
  const { default: worker } = await import(new URL("../dist/server/index.js", import.meta.url).href);
  for (const path of ["/", "/painel"]) {
    const response = await worker.fetch(new Request("http://localhost" + path), {}, {});
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "https://cc-one-hub.vercel.app/espaco/");
  }
});

test("redirects former support pages and credential routes to the Hub", async () => {
  const { default: worker } = await import(new URL("../dist/server/index.js", import.meta.url).href);
  const redirects = {
    "/suporte": "/suporte/?aba=chamados&sistema=lyrva",
    "/gerenciar-acessos/": "/suporte/?aba=gerenciar-acessos&sistema=lyvra",
    "/hub/integracoes": "/suporte/?aba=integracoes&sistema=lyvra",
    "/meta-whatsapp-review": "/suporte/?aba=integracoes&sistema=lyvra",
    "/?view=integracoes": "/suporte/?aba=integracoes&sistema=lyvra",
    "/ativar-acesso": "/acesso/?modo=ativar&sistema=lyvra",
    "/nova-senha": "/acesso/?modo=senha&sistema=lyvra",
  };
  for (const [path, destination] of Object.entries(redirects)) {
    const response = await worker.fetch(new Request("http://localhost" + path), {}, {});
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "https://cc-one-hub.vercel.app" + destination);
  }
});

test("opens a partitioned LYVRA session inside the Hub and preserves the standalone flow", async t => {
  const { default: worker } = await import(new URL("../dist/server/index.js", import.meta.url).href);
  const appOrigin = "https://lyvrafinanceiro.com.br";
  const hubOrigin = "https://cc-one-hub.vercel.app";
  const request = (path, options) => worker.fetch(new Request(appOrigin + path, options), {}, {});

  const direct = await request("/hub/entrar");
  assert.equal(direct.status, 303);
  assert.equal(new URL(direct.headers.get("location")).origin, hubOrigin);
  const [directFlow] = direct.headers.getSetCookie();
  assert.match(directFlow, /^__Host-lyvra-hub-flow=/);
  assert.match(directFlow, /SameSite=Lax/i);
  assert.doesNotMatch(directFlow, /Partitioned/i);

  const embedded = await request("/hub/entrar?embed=1");
  assert.equal(embedded.status, 200);
  const policy = embedded.headers.get("content-security-policy");
  assert.match(policy, /frame-ancestors https:\/\/cc-one-hub\.vercel\.app$/);
  const nonce = policy.match(/'nonce-([\w-]+)'/)[1];
  const [embeddedFlow] = embedded.headers.getSetCookie();
  assert.match(embeddedFlow, /^__Host-lyvra-hub-embedded-flow=/);
  for (const attribute of [/HttpOnly/i, /Secure/i, /SameSite=None/i, /Partitioned/i, /Path=\//i]) {
    assert.match(embeddedFlow, attribute);
  }
  const cookie = embeddedFlow.split(";")[0];
  const { state, verifier } = JSON.parse(decodeURIComponent(cookie.split("=")[1]));
  const html = await embedded.text();
  assert.ok(html.includes(`<script nonce="${nonce}">`));
  assert.match(html, /ceo-club-hub:authorize/);
  assert.ok(html.includes(state));
  assert.ok(!html.includes(verifier));

  const callback = "/hub/callback?" + new URLSearchParams({ embed: "1", state, code: "A".repeat(43) });
  const wrongFlow = await request(callback, { headers: { Cookie: directFlow.split(";")[0] } });
  assert.equal(new URL(wrongFlow.headers.get("location")).pathname, "/hub/indisponivel");
  assert.doesNotMatch(wrongFlow.headers.get("set-cookie"), /embedded-session=/);

  const originalSecret = process.env.HUB_APP_SECRET;
  process.env.HUB_APP_SECRET = "local-test-bridge";
  t.after(() => {
    if (originalSecret === undefined) delete process.env.HUB_APP_SECRET;
    else process.env.HUB_APP_SECRET = originalSecret;
  });
  const token = "B".repeat(43);
  const realFetch = globalThis.fetch;
  const bridgeFetch = t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname !== "/functions/v1/lyvra-hub-native") return realFetch(input, options);
    const body = JSON.parse(options.body);
    if (body.action === "close") {
      assert.equal(body.token, token);
      return Response.json({});
    }
    assert.deepEqual(body, { action: "exchange", code: "A".repeat(43), verifier });
    return Response.json({ token, expiresAt: Date.now() + 120000 });
  });

  const verified = await request(callback, { headers: { Cookie: cookie } });
  assert.equal(new URL(verified.headers.get("location")).pathname, "/painel");
  const [clearFlow, session] = verified.headers.getSetCookie();
  assert.match(clearFlow, /^__Host-lyvra-hub-embedded-flow=;/);
  assert.match(clearFlow, /Max-Age=0/i);
  assert.match(session, /^__Host-lyvra-hub-embedded-session=/);
  assert.match(session, /Partitioned/i);

  const noSession = await request("/painel", { headers: { "Sec-Fetch-Dest": "iframe" } });
  assert.equal(new URL(noSession.headers.get("location"), appOrigin).pathname, "/hub/indisponivel");
  const dashboard = await request("/painel", { headers: { Cookie: session.split(";")[0] } });
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.headers.get("content-security-policy"), "frame-ancestors " + hubOrigin);

  const logout = await request("/api/hub/logout", {
    method: "POST", headers: { Origin: appOrigin, Cookie: session.split(";")[0] },
  });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get("set-cookie"), /^__Host-lyvra-hub-embedded-session=;/);
  assert.match(logout.headers.get("set-cookie"), /Partitioned/i);
  assert.equal(bridgeFetch.mock.callCount(), 2);
});
