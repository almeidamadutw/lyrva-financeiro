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
