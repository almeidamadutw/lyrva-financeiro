import test from "node:test";
import assert from "node:assert/strict";
import { verifyClinicorpCandidates } from "../supabase/functions/whatsapp-payment-reminders/clinicorp.mjs";

const candidate = {
  task_id: 1,
  clinicorp_installment_id: "100",
  clinicorp_patient_id: "200",
  due_date: "2026-12-07",
  post_date: "2026-07-21T02:45:00Z",
  expected_amount: 49.15,
  payer_first_name: "Ágata",
  payer_phone: "5511900005165",
};
const row = {
  id: 100,
  PatientId: 200,
  PatientName: "Ágata Exemplo",
  PostDate: "2026-07-21T01:00:00Z",
  DueDate: "2026-12-07T14:00:00Z",
  PaymentForm: "Boleto Bancário",
  Amount: "49,150",
  PayerName: "  Ágata  Exemplo ",
  PayerPhone: "(11) 90000-1580",
};

function verify(candidates, request, documents = new Map(candidates.map(item => [item.task_id, null]))) {
  return verifyClinicorpCandidates({
    subscriberId: "teste", username: "usuario", token: "token-ficticio", candidates,
    patientDocuments: documents, request,
  });
}

test("verifies the exact title once per posting day and uses the confirmed patient profile phone", async () => {
  const other = { ...candidate, task_id: 2, clinicorp_installment_id: "101", clinicorp_patient_id: "201" };
  const calls = [];
  const response = await verify([candidate, other], async (url, init) => {
    calls.push([url, init]);
    return Response.json({ Items: [row, { ...row, id: 101, PatientId: "201" }] });
  });
  assert.equal(calls.length, 1);
  const [[url, init]] = calls;
  assert.equal(url.origin, "https://api.clinicorp.com");
  assert.equal(url.pathname, "/rest/v1/payment/list");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    subscriber_id: "teste", from: "2026-07-20", to: "2026-07-20", date_type: "postDate",
    include_total_amount: "X", get_amount_with_discounts: "X",
  });
  assert.equal(init.method ?? "GET", "GET");
  assert.equal(init.redirect, "error");
  assert.equal(init.headers["cache-control"], "no-cache");
  assert.deepEqual([...response.values()], Array(2).fill({ firstName: "Ágata", phone: "5511900005165" }));
  const missingTitlePhone = await verify([candidate], async () => Response.json([{ ...row, PayerPhone: undefined }]));
  assert.deepEqual(missingTitlePhone.get(1), { firstName: "Ágata", phone: "5511900005165" });
});

test("rejects unknown, canceled, paid, non-boleto and mismatched current rows", async () => {
  const examples = [
    [{ PaymentReceived: "X" }, "clinicorp_paid"],
    [{ PaymentConfirmed: " x " }, "clinicorp_paid"],
    [{ ExternalStatus: "SETTLED" }, "clinicorp_paid"],
    [{ Canceled: "X", PaymentReceived: "X" }, "clinicorp_cancelled"],
    [{ CancelInstallment: "X" }, "clinicorp_cancelled"],
    [{ ExternalStatus: "CANCELLED" }, "clinicorp_cancelled"],
    [{ ExternalStatus: "REFUNDED" }, "clinicorp_unverified"],
    [{ PaymentReceived: "yes" }, "clinicorp_unverified"],
    [{ PaymentConfirmed: false }, "clinicorp_unverified"],
    [{ ConfirmedDate: "2026-12-07T14:00:00Z" }, "clinicorp_unverified"],
    [{ ReceivedDate: "2026-12-07" }, "clinicorp_unverified"],
    [{ PaymentForm: "Pix" }, "clinicorp_not_boleto"],
    [{ PatientId: 201 }, "clinicorp_mismatch"],
    [{ DueDate: "2026-12-08" }, "clinicorp_mismatch"],
    [{ Amount: "49,16" }, "clinicorp_mismatch"],
    [{ Amount: "49,151" }, "clinicorp_mismatch"],
    [{ PayerName: "Outra Pessoa" }, "clinicorp_payer_identity_review"],
    [{ PayerName: undefined, PatientName: "Ágata Exemplo" }, "clinicorp_payer_identity_review"],
  ];
  for (const [patch, reason] of examples) {
    const result = await verify([candidate], async () => Response.json([{ ...row, ...patch }]));
    assert.deepEqual(result.get(1), { reason }, JSON.stringify(patch));
  }
});

test("holds a same-name third-party payer when the title document differs", async () => {
  const documents = new Map([[1, "01122233345"]]);
  const otherPayer = await verify([candidate], async () => Response.json([{ ...row, PayerDocumentNumber: "011.222.333-00" }]), documents);
  assert.deepEqual(otherPayer.get(1), { reason: "clinicorp_payer_identity_review" });

  const samePayer = await verify([candidate], async () => Response.json([{ ...row, PayerDocumentNumber: "011.222.333-45" }]), documents);
  assert.deepEqual(samePayer.get(1), { firstName: "Ágata", phone: "5511900005165" });

  const removed = await verify([candidate], async () => assert.fail("Unauthenticated candidate must not be checked"), new Map());
  assert.deepEqual(removed.get(1), { reason: "not_eligible" });
});

test("blocks the instruction in either full Clinicorp name before extracting the first name", async () => {
  for (const names of [
    { PatientName: "Paciente fictício (não mandar script)" },
    { PatientName: "Paciente fictício NAO\tMANDAR  SCRIPT" },
    { PayerName: "Ágata Exemplo (NÃO MANDAR SCRIPT)" },
  ]) {
    const reply = await verify([candidate], async () => Response.json([{ ...row, ...names }]));
    assert.deepEqual(reply.get(1), { reason: "clinicorp_reminder_excluded" });
  }

  const missing = await verify([candidate], async () => Response.json([{ ...row, PatientName: " " }]));
  assert.deepEqual(missing.get(1), { reason: "clinicorp_unverified" });
});

test("does not accept ambiguous duplicates or different external title identifiers", async () => {
  const duplicateRow = { ...row, PayerPhone: "11900000009" };
  const duplicates = await verify([candidate], async () => Response.json([row, duplicateRow]));
  assert.deepEqual(duplicates.get(1), { reason: "clinicorp_ambiguous" });

  const wrongId = await verify([candidate], async () => Response.json([{ ...row, id: 101, ExternalTxId: 100 }]));
  assert.deepEqual(wrongId.get(1), { reason: "clinicorp_missing" });

  const alike = await verify([candidate, { ...candidate, task_id: 2 }], async () => assert.fail("No unambiguous request"));
  assert.deepEqual([...alike.values()], Array(2).fill({ reason: "clinicorp_ambiguous" }));
});

test("fails closed on incomplete responses, invalid posting day, and unsafe identifiers", async () => {
  const incompletePayloads = [
    { data: [row], hasMore: true },
    { data: [row], totalCount: 5 },
    { data: [row], results: [] },
    { data: [row], error: "temporarily unavailable" },
    [{ ...row, PostDate: "2026-07-21T04:00:00Z" }],
    "not a row",
  ];
  for (const payload of incompletePayloads) {
    const result = await verify([candidate], async () => Response.json(payload));
    assert.deepEqual(result.get(1), { reason: "clinicorp_unverified" });
  }
  const unsafeId = Number.MAX_SAFE_INTEGER + 1;
  const result = await verify([{ ...candidate, clinicorp_installment_id: String(unsafeId) }],
    async () => Response.json([{ ...row, id: unsafeId }]));
  assert.deepEqual(result.get(1), { reason: "clinicorp_mismatch" });
  const invalidDate = await verify([{ ...candidate, post_date: "2026-02-29" }],
    async () => assert.fail("Invalid source date must not be requested"));
  assert.deepEqual(invalidDate.get(1), { reason: "invalid_candidate" });
});

test("honors a rate guard, avoids later requests after provider failure and reports empty days", async () => {
  const nextDay = { ...candidate, task_id: 2, clinicorp_installment_id: "101", post_date: "2026-07-22" };
  let calls = 0;
  const blocked = await verify([candidate, nextDay], async () => {
    calls += 1;
    return new Response(null, { status: 429 });
  });
  assert.equal(calls, 1);
  assert.deepEqual([...blocked.values()], Array(2).fill({ reason: "clinicorp_rate_limited" }));

  const unavailable = await verify([candidate], async () => { throw new Error("provider is down"); });
  assert.deepEqual(unavailable.get(1), { reason: "clinicorp_unavailable" });

  const empty = await verify([candidate], async () => Response.json({ Data: [] }));
  assert.deepEqual(empty.get(1), { reason: "clinicorp_missing" });
});
