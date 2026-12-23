import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { identity } from "../supabase/functions/_shared/lyvra-hub-protocol.ts";
import { readCheckoutPages } from "../lib/checkout-review.ts";
import { completePortfolio } from "../lib/collection-portfolio.ts";
import { collectionContactStage } from "../lib/collection-contact.ts";
import { createBetaFetch } from "../lib/supabase/support-beta.ts";

const preview = () => createClient("https://beta.lyvra.invalid", "beta", {
  global: { fetch: createBetaFetch() }, accessToken: async () => null,
});
const rpc = async (app, method, args) => {
  const { data, error } = await app.rpc(method, args);
  assert.equal(error, null);
  return data;
};
const follow = (app, ...p_case_ids) => rpc(app, "get_collection_followup", { p_case_ids });
const register = (app, p_case_id, p_channel, p_outcome, p_next_action_at = null) =>
  rpc(app, "register_collection_interaction", { p_case_id, p_channel, p_outcome, p_notes: "Contato de teste", p_next_action_at });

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

test("a régua beta pagina pelo ID sem dividir a contagem e aguarda D+3 úteis", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-19T17:00:00Z") });
  const app = preview();
  const list = (p_portfolio, p_after_id = 0, p_limit = 300) => rpc(app, "get_collection_portfolio_page",
    { p_unit_code: "sorocaba", p_portfolio, p_after_id, p_limit });
  const one = await list("one"), multiple = await list("multiple");
  assert.ok(completePortfolio(one, "one") && completePortfolio(multiple, "multiple"));
  assert.deepEqual(one.map(r => [r.id,r.overdue_count,r.is_eligible]), [[11,1,true],[310,1,false]]);
  assert.equal(one[1].due_date, "2026-12-18");
  assert.equal(one[1].eligible_at, "2026-12-23");
  assert.deepEqual(multiple.slice(0,2).map(r => r.id), [12,13]);
  assert.deepEqual(multiple.map(r => r.overdue_count), [2,2,3,3,3,4,4,4,4]);
  assert.equal(multiple[5].due_date, "2026-09-19");
  assert.equal(multiple.at(-1).is_eligible, false);
  assert.deepEqual(await list("multiple", 110, 3), multiple.slice(3,6));
  assert.deepEqual(await follow(app, 310, 213, 123456), []);
  const bad = await app.rpc("register_collection_interaction",
    { p_case_id: 213, p_outcome: "contact", p_channel: "call", p_notes: "Indisponível" });
  assert.ok(bad.error);
  const summary = await rpc(app, "get_collection_analytics",
    { p_unit_code: "sorocaba", p_date_from: "2026-09-01", p_date_to: "2026-12-31" });
  assert.equal(summary.pending.amount, 9 * 150);
  assert.deepEqual(summary.aging.map(r => r.count), [4,2,2,1]);
  assert.equal(summary.monthly.reduce((total,r) => total + r.pending, 0), summary.pending.amount);
});

test("o beta compartilha a etapa entre irmãos apenas na mesma unidade e preserva a promessa do boleto", async t => {
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("Acesso externo"); });
  const app = preview();
  assert.equal((await follow(app,110))[0].last_collection, null);
  const promised = "2026-12-30T12:00:00.000Z";
  const id = await register(app, 110, "whatsapp", "promise", promised);
  const [own, other] = await follow(app, 110, 120, 110);
  assert.equal(own.last_action_next_at, promised);
  assert.deepEqual(own.last_collection, { id, collection_case_id: 110, channel: "whatsapp", outcome: "promise",
    occurred_at: own.latest_interaction.occurred_at, performed_by: "beta" });
  assert.equal(other.has_patient_contact, false);
  const [sibling] = await follow(app, 111);
  assert.deepEqual(sibling, { collection_case_id: 111, latest_interaction: null, last_action_outcome: null,
    last_action_next_at: null, has_patient_contact: true, patient_contact_outcome: "promise", last_collection: null });
  assert.deepEqual(collectionContactStage("pending_contact", null, sibling), { stage: "negotiation", contactOnAnotherBill: true });
  const detail = await rpc(app, "get_renegotiation", { p_id: "c:110" });
  assert.deepEqual(detail.choices.map(row => row.caseId), [110,111,112]);
  await register(app, 110, "call", "note");
  const [noted] = await follow(app, 110);
  assert.equal(noted.latest_interaction.outcome, "note");
  assert.deepEqual(noted.last_collection, own.last_collection);
  assert.equal(noted.last_action_outcome, "promise");
  assert.equal(noted.last_action_next_at, promised);
  const [legacy] = await rpc(app, "get_collection_contact_context", { p_case_ids: [110] });
  assert.equal("last_collection" in legacy, false);
  assert.equal(legacy.last_action_outcome, "note");
  assert.equal((await follow(preview(),110))[0].has_patient_contact, false);
  assert.equal(network.mock.callCount(), 0);
});

test("a última cobrança beta conserva canal e autoria, ignora protestos e registra pagamento sem baixar", async () => {
  const app = preview();
  for (const [channel, outcome] of [["call","no_contact"],["email","contact"],["in_person","negotiation"],["whatsapp","payment"]]) {
    const id = await register(app, 12, channel, outcome, "2026-12-31T12:00:00Z");
    const [item] = await follow(app, 12);
    assert.equal(item.last_collection.id, id);
    assert.equal(item.last_collection.channel, channel);
    assert.equal(item.last_action_outcome, outcome === "payment" ? "payment_reported" : outcome);
  }
  const [paid] = await follow(app, 12);
  assert.equal(paid.last_action_next_at, null);
  assert.equal(paid.last_collection.outcome, "payment_reported");
  assert.equal((await rpc(app, "get_clinicorp_case_verification", { p_case_id: 12 })).state, "ready");
  await rpc(app, "record_collection_notice", { p_case_id: 12, p_kind: "protested", p_note: "Exemplo" });
  const [protested] = await follow(app, 12);
  assert.equal(protested.latest_interaction.channel, "system");
  assert.equal(protested.last_action_outcome, "protest");
  assert.deepEqual(protested.last_collection, paid.last_collection);
  await register(app, 11, "call", "protest");
  assert.equal((await follow(app, 11))[0].last_collection, null);
  await register(app, 13, "call", "renegotiated");
  assert.deepEqual(await follow(app, 13), []);
  assert.ok((await app.rpc("register_collection_interaction", {
    p_case_id: 21, p_channel: "other", p_outcome: "contact", p_notes: "Teste",
  })).error);
  for (const p_case_ids of [null, [[12]], Array(501).fill(12)]) {
    assert.equal((await app.rpc("get_collection_followup", { p_case_ids })).error.code, "22023");
  }
});

test("o contato na renegociação beta aparece no boleto de origem e concluir o acordo preserva a tentativa", async () => {
  const app = preview();
  const p_id = "c:12";
  await rpc(app, "get_renegotiation", { p_id });
  const contact = { action: "contact", channel: "email", note: "Proposta por e-mail", originals: ["12"] };
  const save = (p_revision,p_change) => rpc(app, "save_renegotiation", { p_id, p_revision, p_change });
  for (const channel of ["system", null, "invalid"]) {
    assert.ok((await app.rpc("save_renegotiation", { p_id, p_revision: 0, p_change: { ...contact, channel } })).error);
  }
  assert.equal((await follow(app, 12))[0].latest_interaction, null);
  await save(0, { ...contact, channel: undefined });
  assert.equal((await follow(app, 12))[0].last_collection.channel, "call");
  await save(1, contact);
  const [first, sibling] = await follow(app,12,13);
  assert.equal(first.last_collection.channel, "email");
  assert.equal(first.last_collection.outcome, "negotiation");
  assert.equal(sibling.last_collection, null);
  assert.equal(sibling.patient_contact_outcome, "negotiation");
  const promised = "2027-01-15";
  await save(2, { action: "close", originals: ["12"], offered: 150, promised, note: "Acordo",
    parts: [{ id: null, amount: 150, due: promised }] });
  assert.equal((await rpc(app, "get_renegotiation", { p_id })).row.status, "waiting");
  assert.deepEqual((await follow(app,12))[0].last_collection, first.last_collection);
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
