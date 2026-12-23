import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { identity } from "../supabase/functions/_shared/lyvra-hub-protocol.ts";
import { readCheckoutPages } from "../lib/checkout-review.ts";
import { createBetaFetch } from "../lib/supabase/support-beta.ts";

test("o modo beta verifica o suporte do Hub independentemente do papel nativo", () => {
  for (const isSupport of [true, false, null, "true", 1, undefined]) {
    const session = identity({
      user: { id: randomUUID(), displayName: "Pessoa de teste", isSupport },
      grant: { app: "lyvra", role: isSupport === true ? "membro" : "suporte", subject: randomUUID(), units: ["salto"] },
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    assert.equal(session.user.isSupport, isSupport === true);
  }
});

test("a simulação não consulta a rede e as mudanças ficam apenas nesta instância", async t => {
  const outbound = t.mock.method(globalThis, "fetch", () => { throw new Error("Acesso externo"); });
  const preview = () => createClient("https://beta.lyvra.invalid", "beta", {
    global: { fetch: createBetaFetch() }, accessToken: async () => null,
  });
  const app = preview();
  const scope = { p_unit_code: "salto_de_pirapora" };
  const list = async client => (await readCheckoutPages("salto", async (p_unit_code,p_offset) =>
    (await client.rpc("get_checkout_review", {p_unit_code,p_offset})).data)).items;
  const [row] = await list(app);
  assert.equal(row.stage, "open");
  const change = { p_id: row.id, p_revision: row.revision, p_field: "stage", p_value: "closed" };
  assert.equal((await app.rpc("record_checkout_review", change)).data.ok, true);
  assert.equal((await list(app))[0].stage, "closed");
  assert.equal((await list(preview()))[0].stage, "open");
  assert.ok((await app.rpc("record_checkout_review", change)).error);

  const approvals = async () => (await app.rpc("get_pending_professional_pay_approvals", scope)).data;
  const [approval] = await approvals();
  assert.equal((await app.rpc("approve_professional_attendance", { p_attendance_id: approval.id })).error,null);
  assert.deepEqual(await approvals(),[]);
  const pending = async () => (await app.from("financial_tasks").select("*").in("status",["pending"])).data;
  assert.equal((await pending()).length,2);
  await app.from("financial_tasks").update({status:"completed"}).eq("id",1);
  assert.equal((await pending()).length,1);
  assert.ok((await app.rpc("unimplemented_write", {})).error);
  assert.ok((await app.functions.invoke("whatsapp-payment-reminders", { body:{} })).error);
  assert.equal(outbound.mock.callCount(), 0);
});

test("a API valida o usuário do Hub antes de ativar o beta e não envia token de produção", async t => {
  const { default: worker } = await import(new URL("../dist/server/index.js", import.meta.url).href);
  // Let Vinext install its request-scoped fetch before replacing the bridge.
  await worker.fetch(new Request("https://lyvrafinanceiro.com.br/login"), {}, {});
  const originalSecret = process.env.HUB_APP_SECRET;
  process.env.HUB_APP_SECRET = "test";
  t.after(() => {
    if (originalSecret === undefined) delete process.env.HUB_APP_SECRET;
    else process.env.HUB_APP_SECRET = originalSecret;
  });
  const subject = randomUUID();
  const claims = { sub: subject, session_id: randomUUID(), exp: Math.floor(Date.now()/1000) + 3600 };
  const accessToken = "test." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".test";
  let support;
  let native = subject;
  t.mock.method(globalThis, "fetch", async () => Response.json({ accessToken, subject: native, isSupport: support }));
  const origin = "https://lyvrafinanceiro.com.br";
  const endpoint = (beta = true) => worker.fetch(new Request(origin + "/api/hub/session", {
    method: "POST", headers: {
      Origin: origin, Cookie: "__Host-lyvra-hub-embedded-session=" + "A".repeat(43),
      ...(beta ? { "X-Lyvra-Mode": "beta" } : {}),
    },
  }), {}, {});
  for (support of [undefined, false, "true", 1]) assert.equal((await endpoint()).status,403);
  support = true;
  assert.deepEqual(await (await endpoint()).json(), { beta:true });
  assert.equal((await (await endpoint(false)).json()).accessToken, accessToken);
  native = randomUUID();
  assert.equal((await endpoint()).status,401);
});
