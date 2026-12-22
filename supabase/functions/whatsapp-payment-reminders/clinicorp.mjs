import { normalizePostDateRows, sourcePostingDay, sourceRowId } from "../clinicorp-financial-sync/source-response.mjs";
import { normalizeClinicorpContactPhone } from "../clinicorp-reminder-contacts/patient-contact.mjs";

const WRAPPERS = ["data", "Data", "items", "Items", "results", "Results"];
const MAX_RESPONSE_LENGTH = 6_000_000;
const PAYMENT_FLAGS = ["PaymentReceived", "PaymentConfirmed", "Canceled", "CancelInstallment"];
const CANCELLED = new Set(["CANCELED", "CANCELLED", "CANCELADO", "CANCELADA", "SUPERSEDED", "VOID", "VOIDED"]);
const PAID = new Set(["PAID", "RECEIVED", "PAYMENT_RECEIVED", "CONFIRMED", "PAYMENT_CONFIRMED", "SETTLED",
  "PAGO", "PAGA", "RECEBIDO", "RECEBIDA", "LIQUIDADO", "LIQUIDADA"]);
const OPEN = new Set(["", "OPEN", "PENDING", "UNPAID", "ACTIVE", "REGISTERED", "ISSUED", "CREATED", "OVERDUE",
  "ABERTO", "EM_ABERTO", "PENDENTE", "ATIVO", "REGISTRADO", "EMITIDO", "VENCIDO"]);

/** @typedef {{task_id: number, clinicorp_installment_id: string, clinicorp_patient_id: string,
 * due_date: string, post_date: string | null, expected_amount: number | string,
 * payer_first_name: string, payer_phone: string, approval_id?: string | null, approved_payer?: Record<string,string|null> | null,
 * payer_phone_source?: "clinicorp_patient" | "clinicorp_boleto" | null}} Candidate */
/** @typedef {{firstName: string, phone: string, phoneSource?: "clinicorp_boleto", approvalId?: string} | {reason: string}} Outcome */

function validIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function clinicorpDay(value) {
  const day = sourcePostingDay(value);
  return validIsoDate(day) ? day : "";
}

function identifier(value) {
  if (typeof value === "string") return value.trim();
  return typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "";
}

function amountInCents(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parts = /^(\d+)(?:[.,](\d{1,2})0*)?$/.exec(String(value).trim());
  if (!parts) return null;
  const amount = Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function recipientFirstName(value) {
  if (typeof value !== "string") return "";
  const firstName = value.trim().split(/\s+/, 1)[0];
  return /\p{L}/u.test(firstName) ? firstName : "";
}

function normalizedName(value) {
  return typeof value === "string"
    ? value.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "")
    : "";
}

function documentDigits(value) {
  const digits = identifier(value).replace(/\D/g, "");
  return /^(?:\d{11}|\d{14})$/.test(digits) ? digits : "";
}

function verifiedDocumentDigits(value) {
  const input = identifier(value);
  if (!/^[\d./\s-]+$/.test(input)) return "";
  const digits = documentDigits(input);
  if (!digits || /^(\d)\1+$/.test(digits)) return "";

  for (const index of [digits.length - 2, digits.length - 1]) {
    const sum = Array.from(digits.slice(0, index), Number).reduce((total, digit, position) => {
      const distance = index - position;
      const weight = digits.length === 11 ? distance + 1 : (distance - 1) % 8 + 2;
      return total + digit * weight;
    }, 0);
    const remainder = sum % 11;
    if (Number(digits[index]) !== (remainder < 2 ? 0 : 11 - remainder)) return "";
  }
  return digits;
}

/** @returns {Outcome} */
function verifyBoletoPayer(candidate, row, patientDocument) {
  const patient = verifiedDocumentDigits(patientDocument);
  const payerDocuments = [row.PayerDocumentNumber, row.PayerCPF].map(verifiedDocumentDigits).filter(Boolean);
  if (!patient || !payerDocuments.length || payerDocuments.some((document) => document !== patient)) {
    return { reason: "clinicorp_payer_identity_review" };
  }

  const rawPhone = identifier(row.PayerPhone);
  const phone = normalizeClinicorpContactPhone(rawPhone);
  if (!phone || (rawPhone.startsWith("+") && rawPhone.replace(/\D/g, "") !== phone)) {
    return { reason: "clinicorp_payer_missing" };
  }
  if (phone !== candidate.payer_phone) return { reason: "clinicorp_payer_changed" };
  return { firstName: candidate.payer_first_name, phone, phoneSource: "clinicorp_boleto" };
}

function hasReminderExclusion(value) {
  if (typeof value !== "string") return false;
  const normalized = value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return /(?:^|[^\p{L}\p{N}])nao\s+mandar\s+script(?:$|[^\p{L}\p{N}])/u.test(normalized);
}

function providerRows(payload, day) {
  const object = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  const wrappers = object ? WRAPPERS.filter((key) => Array.isArray(object[key])) : [];
  if (wrappers.length > 1) throw new Error("Resposta ambígua do Clinicorp.");
  const raw = Array.isArray(payload) ? payload : wrappers.length ? object[wrappers[0]] : [payload];
  if (object && (object.has_more || object.hasMore || object.next_cursor || object.nextCursor
    || object.next_page || object.nextPage || (wrappers.length && [object.total, object.total_count, object.totalCount]
      .some((total) => Number(total) > raw.length)))) {
    throw new Error("Resposta incompleta do Clinicorp.");
  }
  const rows = normalizePostDateRows(payload, day);
  const duplicates = new Set();
  const seen = new Set();
  for (const row of raw) {
    const id = sourceRowId(row);
    // Normalizing collapses repeated IDs. Preserve this check because a duplicate
    // can contradict the payer or patient even when fiscal fields agree.
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return { rows: new Map(rows.map((row) => [sourceRowId(row), row])), duplicates };
}

/** @returns {Outcome} */
function verifyRow(candidate, row, rawPatientDocument) {
  const exactId = identifier(row.id) || identifier(row.ExternalTxId);
  if (exactId !== identifier(candidate.clinicorp_installment_id)
    || !exactId
    || (row.id != null && String(row.id).trim() && !identifier(row.id))
    || identifier(row.PatientId) !== identifier(candidate.clinicorp_patient_id)
    || clinicorpDay(row.DueDate) !== candidate.due_date
    || amountInCents(row.Amount) !== amountInCents(candidate.expected_amount)) {
    return { reason: "clinicorp_mismatch" };
  }
  if (!/\bboleto\b/i.test(row.PaymentForm)) return { reason: "clinicorp_not_boleto" };

  // An absent or blank flag is the Clinicorp representation for false.
  // Reject values outside that documented convention rather than coercing them.
  const [received, confirmed, canceled, cancelledInstallment] = PAYMENT_FLAGS.map((field) =>
    String(row[field] ?? "").trim().toUpperCase());
  const externalStatus = String(row.ExternalStatus ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (canceled === "X" || cancelledInstallment === "X" || CANCELLED.has(externalStatus)) {
    return { reason: "clinicorp_cancelled" };
  }
  if (received === "X" || confirmed === "X" || PAID.has(externalStatus)) {
    return { reason: "clinicorp_paid" };
  }
  const hasPaymentDate = [row.ConfirmedDate, row.ReceivedDate].some(value => String(value ?? "").trim() !== "");
  if (received || confirmed || canceled || cancelledInstallment || hasPaymentDate || !OPEN.has(externalStatus)) {
    return { reason: "clinicorp_unverified" };
  }

  if (hasReminderExclusion(row.PatientName) || hasReminderExclusion(row.PayerName)) {
    return { reason: "clinicorp_reminder_excluded" };
  }
  if (typeof row.PatientName !== "string" || !row.PatientName.trim()) {
    return { reason: "clinicorp_unverified" };
  }

  // A review grants permission for one specific title and the patient's
  // directory contact. Even the reviewed payer must match the live record.
  if (candidate.approval_id != null || candidate.approved_payer != null) {
    const approved = candidate.approved_payer;
    const fields = ["PatientName", "PayerName", "PayerDocumentNumber", "PayerCPF", "PayerPhone"];
    if (candidate.payer_phone_source !== "clinicorp_patient" || !candidate.approval_id
      || !approved || !recipientFirstName(row.PayerName)
      || fields.some(key => !Object.hasOwn(approved, key)
        || (row[key] != null && !identifier(row[key]) && typeof row[key] !== "string")
        || identifier(row[key]) !== identifier(approved[key]))) {
      return { reason: "clinicorp_payer_identity_review" };
    }
    return { firstName: candidate.payer_first_name, phone: candidate.payer_phone, approvalId: candidate.approval_id };
  }

  if (candidate.payer_phone_source === "clinicorp_boleto") {
    return verifyBoletoPayer(candidate, row, rawPatientDocument);
  }

  const patientDocument = documentDigits(rawPatientDocument);
  const payerDocument = documentDigits(row.PayerDocumentNumber) || documentDigits(row.PayerCPF);
  const patientName = normalizedName(row.PatientName);
  const samePatient = patientDocument && payerDocument
    ? patientDocument === payerDocument
    : Boolean(patientName) && patientName === normalizedName(row.PayerName);
  if (!samePatient) return { reason: "clinicorp_payer_identity_review" };

  // This contact comes from the verified patient directory. The financial lookup
  // only reconfirms the title and who is responsible for it.
  return { firstName: candidate.payer_first_name, phone: candidate.payer_phone };
}

/**
 * Read one exact Clinicorp posting day for each group. Production injects a request
 * adapter that owns the shared, per-unit Clinicorp limit and records provider pauses.
 * @param {{subscriberId: string, username: string, token: string, candidates: Candidate[], patientDocuments: Map<number, string | null>, request?: typeof fetch}} options
 * @returns {Promise<Map<number, Outcome>>}
 */
export async function verifyClinicorpCandidates({ subscriberId, username, token, candidates, patientDocuments, request = fetch }) {
  /** @type {Map<number, Outcome>} */
  const outcomes = new Map();
  if (!subscriberId?.trim() || !username?.trim() || !token?.trim()) {
    for (const candidate of candidates) outcomes.set(candidate.task_id, { reason: "clinicorp_unavailable" });
    return outcomes;
  }
  /** @type {Map<string, Candidate[]>} */
  const groups = new Map();
  const taskCounts = new Map();
  const titleCounts = new Map();
  for (const candidate of candidates) {
    taskCounts.set(candidate.task_id, (taskCounts.get(candidate.task_id) ?? 0) + 1);
    const id = identifier(candidate.clinicorp_installment_id);
    if (id) titleCounts.set(id, (titleCounts.get(id) ?? 0) + 1);
  }
  for (const candidate of candidates) {
    const titleId = identifier(candidate.clinicorp_installment_id);
    const postingDay = clinicorpDay(candidate.post_date);
    if (!Number.isSafeInteger(candidate.task_id) || !titleId || !identifier(candidate.clinicorp_patient_id)
      || !postingDay || !validIsoDate(candidate.due_date) || amountInCents(candidate.expected_amount) === null
      || (candidate.payer_phone_source != null && !["clinicorp_patient", "clinicorp_boleto"].includes(candidate.payer_phone_source))
      || !recipientFirstName(candidate.payer_first_name) || !/^55[1-9][0-9]{9,10}$/.test(candidate.payer_phone)) {
      outcomes.set(candidate.task_id, { reason: "invalid_candidate" });
    } else if (!patientDocuments.has(candidate.task_id)) {
      outcomes.set(candidate.task_id, { reason: "not_eligible" });
    } else if (taskCounts.get(candidate.task_id) > 1 || titleCounts.get(titleId) > 1) {
      outcomes.set(candidate.task_id, { reason: "clinicorp_ambiguous" });
    } else {
      const group = groups.get(postingDay) ?? [];
      group.push(candidate);
      groups.set(postingDay, group);
    }
  }

  let sourceFailure = "";
  for (const [day, group] of groups) {
    if (sourceFailure) {
      for (const candidate of group) outcomes.set(candidate.task_id, { reason: sourceFailure });
      continue;
    }
    const endpoint = new URL("https://api.clinicorp.com/rest/v1/payment/list");
    endpoint.search = new URLSearchParams({
      subscriber_id: subscriberId.trim(), from: day, to: day, date_type: "postDate",
      include_total_amount: "X", get_amount_with_discounts: "X",
    }).toString();
    let response;
    try {
      response = await request(endpoint, {
        headers: { accept: "application/json", authorization: `Basic ${btoa(`${username}:${token}`)}`, "cache-control": "no-cache" },
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      sourceFailure = "clinicorp_unavailable";
    }
    if (response?.status === 429) sourceFailure = "clinicorp_rate_limited";
    else if (response?.status !== 200) sourceFailure ||= "clinicorp_unavailable";

    if (!sourceFailure && response) {
      try {
        if (Number(response.headers.get("content-length")) > MAX_RESPONSE_LENGTH) throw new Error();
        const body = await response.text();
        if (body.length > MAX_RESPONSE_LENGTH) throw new Error();
        const page = providerRows(JSON.parse(body), day);
        for (const candidate of group) {
          const id = identifier(candidate.clinicorp_installment_id);
          const row = page.rows.get(id);
          const result = page.duplicates.has(id) ? { reason: "clinicorp_ambiguous" }
            : row ? verifyRow(candidate, row, patientDocuments.get(candidate.task_id)) : { reason: "clinicorp_missing" };
          outcomes.set(candidate.task_id, result);
        }
      } catch {
        sourceFailure = "clinicorp_unverified";
      }
    }
    if (sourceFailure) {
      for (const candidate of group) outcomes.set(candidate.task_id, { reason: sourceFailure });
    }
  }
  return outcomes;
}
