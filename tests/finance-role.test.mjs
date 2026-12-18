import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { identity } from "../supabase/functions/_shared/lyvra-hub-protocol.ts";
import { canReviewReminders } from "../supabase/functions/_shared/finance-role.ts";

function access(area, role = "membro", units = ["salto"]) {
  return identity({
    user: {id: randomUUID(), displayName: "Equipe de teste"},
    grant: {app: "lyvra", subject: randomUUID(), role, units, provision: {kind: "new", area}},
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
}

test("Financeiro preserva o papel, as unidades e a área dos vínculos anteriores", () => {
  for (const area of ["financeiro", "collections", "invoices", "reminders"]) {
    const { grant } = access(area);
    assert.equal(grant.role, "membro");
    assert.deepEqual(grant.units, ["salto"]);
    assert.equal(grant.provision.area, area);
    assert.equal(canReviewReminders({ role: grant.role, operational_area: area, is_active: true }), true);
    assert.equal(canReviewReminders({ role: grant.role, operational_area: area, is_active: false }), false);
  }
});

test("Financeiro não substitui perfil de gestão ou suporte e exige unidade válida no vínculo", () => {
  for (const role of ["suporte", "gestora", "ceo", "admin"]) assert.equal(access("financeiro", role), null);
  assert.equal(access("financeiro", "membro", []), null);
  assert.equal(access("financeiro", "membro", [" "]), null);
  for (const area of [null, "management", "support", "none", "geral"]) {
    assert.equal(access(area), null);
    assert.equal(canReviewReminders({ role:"membro", operational_area:area, is_active:true }), false);
  }
  assert.equal(canReviewReminders({ role:"suporte", operational_area:"financeiro", is_active:true }), false);
  assert.equal(canReviewReminders({ role:"gestora", operational_area:"management", is_active:true }), true);
  assert.equal(canReviewReminders({ role:"ceo", operational_area:"management", is_active:true }), true);
  assert.equal(canReviewReminders(null), false);
});
