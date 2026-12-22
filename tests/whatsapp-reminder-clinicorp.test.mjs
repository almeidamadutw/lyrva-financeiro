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
const boletoCandidate = { ...candidate, payer_phone_source: "clinicorp_boleto" };
const patientCpf = "00000000191";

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

test("attests the boleto phone only when the live phone and the payer document match", async () => {
  for (const [patientDocument, payer] of [
    [patientCpf, { PayerCPF: "000.000.001-91", PayerPhone: "(11) 90000-5165" }],
    [patientCpf, { PayerDocumentNumber: patientCpf, PayerCPF: patientCpf, PayerPhone: 11900005165 }],
    ["99.999.999/0001-91", { PayerDocumentNumber: "99999999000191", PayerPhone: "+55 (11) 90000-5165" }],
  ]) {
    const response = await verify([boletoCandidate], async () => Response.json([{ ...row, ...payer }]),
      new Map([[1, patientDocument]]));
    assert.deepEqual(response.get(1), { firstName: "Ágata", phone: candidate.payer_phone, phoneSource: "clinicorp_boleto" });
  }
});

test("rejects the alternate number when the boleto phone is missing, invalid or has changed", async () => {
  for (const [PayerPhone, reason] of [
    [row.PayerPhone, "clinicorp_payer_changed"],
    [null, "clinicorp_payer_missing"],
    ["WhatsApp: (11) 90000-5165", "clinicorp_payer_missing"],
    ["+11 (90000) 5165", "clinicorp_payer_missing"],
  ]) {
    const response = await verify([boletoCandidate], async () => Response.json([{ ...row, PayerCPF: patientCpf, PayerPhone }]),
      new Map([[1, patientCpf]]));
    assert.deepEqual(response.get(1), { reason });
  }
});

test("requires a valid unambiguous same-payer document for boleto phone even when the names match", async () => {
  for (const [patientDocument, payer] of [
    [null, { PayerCPF: patientCpf }],
    [patientCpf, {}],
    [patientCpf, { PayerDocumentNumber: "00000000272" }],
    [patientCpf, { PayerDocumentNumber: patientCpf, PayerCPF: "00000000272" }],
    ["00000000190", { PayerDocumentNumber: "00000000190" }],
    ["00000000000", { PayerDocumentNumber: "00000000000" }],
    [patientCpf, { PayerCPF: "CPF: 000.000.001-91" }],
  ]) {
    const response = await verify([boletoCandidate],
      async () => Response.json([{ ...row, PayerPhone: candidate.payer_phone, ...payer }]), new Map([[1, patientDocument]]));
    assert.deepEqual(response.get(1), { reason: "clinicorp_payer_identity_review" });
  }
});

test("preserves the patient-directory check and rejects unrecognized contact sources", async () => {
  const profileCandidate = { ...candidate, payer_phone_source: "clinicorp_patient" };
  const profile = await verify([profileCandidate], async () => Response.json([row]));
  assert.deepEqual(profile.get(1), { firstName: "Ágata", phone: candidate.payer_phone });

  const unknownSource = { ...candidate, payer_phone_source: "unrecognized" };
  const unknown = await verify([unknownSource], async () => assert.fail("An unknown source must not be checked"));
  assert.deepEqual(unknown.get(1), { reason: "invalid_candidate" });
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

test("accepts a reviewed third party only for the same live, unpaid title and the verified patient phone", async () => {
  const identity = {
    PatientName: row.PatientName, PayerName: "Responsável do teste", PayerDocumentNumber: "00000000191",
    PayerCPF: null, PayerPhone: "11900000009",
  };
  const reviewed = {
    ...candidate, payer_phone_source: "clinicorp_patient",
    approved_payer: identity, approval_id: "00000000-0000-0000-0000-000000000001",
  };
  const check = async (patch = {}, contact = reviewed) =>
    (await verify([contact], async () => Response.json([{ ...row, ...identity, ...patch }]))).get(1);
  assert.deepEqual(await check(), {
    firstName: candidate.payer_first_name, phone: candidate.payer_phone, approvalId: reviewed.approval_id,
  });
  for (const changed of [
    { PayerName: "Outra pessoa" }, { PayerDocumentNumber: "00000000272" }, { PayerCPF: "00000000272" },
    { PayerPhone: "11900000010" }, { PatientName: "Outro paciente" }, { PayerName: "" },
  ]) assert.deepEqual(await check(changed), { reason: "clinicorp_payer_identity_review" });
  for (const changed of [{ approval_id: null }, { approved_payer: null }, { payer_phone_source: "clinicorp_boleto" }]) {
    assert.deepEqual(await check({}, { ...reviewed, ...changed }), { reason: "clinicorp_payer_identity_review" });
  }
  assert.deepEqual(await check({ PaymentReceived: "X" }), { reason: "clinicorp_paid" });
  assert.deepEqual(await check({ ExternalStatus: "UNKNOWN" }), { reason: "clinicorp_unverified" });
  assert.deepEqual(await check({ CancelInstallment: "X" }), { reason: "clinicorp_cancelled" });
  assert.deepEqual(await check({ PayerName: "Teste NÃO MANDAR SCRIPT" }), { reason: "clinicorp_reminder_excluded" });
});
