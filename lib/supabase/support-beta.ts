import { createPayablesRobotBeta } from "./payables-robot-beta.ts";
import { createPayablesBeta } from "./payables-beta.ts";
import { annualArrearsBeta } from "./arrears-beta.ts";
import { createReviewBeta, createRoutinesBeta, goalsBeta } from "./routines-beta.ts";
import { createMonthlyBeta } from "./monthly-beta.ts";
import { contactChannels } from "../collection-followup.ts";
import type { CollectionPortfolioRow } from "./database.types";
import type { Termination } from "../patient-terminations";
import type { AgreementChange, Renegotiation } from "../renegotiations";

const units = [
  { id: 1, code: "sorocaba", name: "Sorocaba", is_active: true },
  { id: 2, code: "salto_de_pirapora", name: "Salto de Pirapora", is_active: true },
];
type Row = Record<string, unknown>;
const localDay = (delta = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" })
  .format(new Date(Date.now() + delta * 86400000));
const unavailable = () => Response.json({ message: "Operação indisponível no modo beta." }, { status: 403 });

const channels = Object.keys(contactChannels);
const attempts = ["contact", "no_contact", "negotiation", "promise", "payment_reported", "payment"];
type Interaction = {
  collection_case_id: number; id: number; channel: string; performed_by: string | null;
  occurred_at: string; notes: string; outcome: string; next_action_at: string | null;
};
const active = (row: CollectionPortfolioRow) => !["closed", "paid"].includes(row.status);
const siblings = (a: CollectionPortfolioRow, b: CollectionPortfolioRow) =>
  a.unit_id === b.unit_id && a.patient_id === b.patient_id;

// Match private.add_business_days for the demo's D+3 contact window.
function eligibleDay(due: string) {
  const day = new Date(due + "T00:00:00Z");
  for (let remaining = 3; remaining;) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) remaining--;
  }
  return day.toISOString().slice(0, 10);
}

function exampleCases(today: string, stamp: string): CollectionPortfolioRow[] {
  return units.flatMap(u => {
    const prefix = u.id * 10;
    const group = (start: number, patient: number, label: string, delays: number[], first = 1) =>
      delays.map((delay, i) => {
        const due = localDay(-delay), eligible = eligibleDay(due);
        return {
          id: start + i, unit_id: u.id, unit_name: u.name, unit_code: u.code,
          patient_id: patient, patient_name: "Paciente Beta " + label, phone: null,
          installment_id: start + i, installment_number: first + i, open_amount: 150,
          due_date: due, eligible_at: eligible, is_eligible: eligible <= today, overdue_count: delays.length,
          status: "pending_contact", installment_status: "open", source_verified_at: stamp, updated_at: stamp,
          responsible_user_id: null, responsible_name: "Equipe Beta", next_action_at: null, notes: null, protested_at: null,
        };
      });
    return [
      ...group(prefix + 1, prefix + 1, u.id + "A", [10]),
      ...group(prefix + 2, prefix + 2, u.id + "B", [20, 30], 2),
      // The same fictional patient at both clinics tests isolation by unit.
      ...group(100 + prefix, 100, "C", [70, 40, 10]),
      ...group(200 + prefix, prefix + 4, u.id + "D", [91, 61, 31, 1]),
      ...group(300 + prefix, prefix + 5, u.id + "E", [1]),
    ];
  }).sort((a,b) => a.id - b.id);
}

// A new instance lives for one preview document. There is no network fallback
// and no production key. Unknown operations fail instead of simulating success.
export function createBetaWorkspace() {
  const payables = createPayablesBeta();
  return {
    betaFetch: createBetaFetch(payables),
    robot: createPayablesRobotBeta(payables),
    saltoRobot: createPayablesRobotBeta(payables, "salto_de_pirapora"),
  };
}

export function createBetaFetch(payables = createPayablesBeta()): typeof fetch {
  const today = localDay();
  const stamp = new Date().toISOString();
  const routines = createRoutinesBeta();
  const reviews = createReviewBeta();
  const monthlyClosing = createMonthlyBeta(stamp, units);
  const tasks = units.map(u => ({
    id: u.id, unit_id: u.id, patient_id: u.id, installment_id: u.id, kind: "payment_reminder",
    title: "Conferir boleto de teste", description: u.name, due_at: today + "T09:00:00-03:00",
    status: "pending", assigned_to: null,
  }));
  const checkouts = units.map(u => ({
    id: crypto.randomUUID(), unit_code: u.code, unit_name: u.name, patient_name: "Paciente Beta " + u.id,
    approved_on: today, report_on: null, posted_on: null, paid_on: null, estimate_found: true, treatment_id: "BETA-" + u.id,
    amount_cents: 50000, checkout_cents: 15000, notes: "Exemplo de pagamento parcial",
    contract: "unknown", nezva_signed: null, nezva_at: null, stage: "open", revision: 1,
  }));
  const cases = exampleCases(today, stamp);
  const terminations = new Map<string, Termination>();
  const contacts: Interaction[] = [];
  function register(item: CollectionPortfolioRow, channel: string, outcome: string, notes: string, next: string | null) {
    const occurred_at = new Date().toISOString();
    const next_action_at = ["payment", "renegotiated"].includes(outcome) ? null : next;
    contacts.unshift({ id: contacts.length + 1, collection_case_id: item.id, occurred_at, notes, next_action_at,
      outcome: outcome === "payment" ? "payment_reported" : outcome, channel, performed_by: channel === "system" && outcome!=="protest" ? null : "beta" });
    item.updated_at = occurred_at;
    item.next_action_at = next_action_at;
    item.status = outcome === "protest" ? "protested" : outcome === "renegotiated" ? "closed"
      : ["promise", "payment"].includes(outcome) ? "promise" : outcome === "no_contact" ? "pending_contact" : "negotiating";
    if (outcome === "protest") item.protested_at ??= occurred_at;
    return contacts.length;
  }

  function context(item: CollectionPortfolioRow, followup: boolean) {
    // History is newest first. Only the patient's stage crosses open bills at the same clinic.
    const ids = new Set(cases.filter(r => siblings(item, r) && active(r) && r.is_eligible).map(r => r.id));
    const own = contacts.filter(c => c.collection_case_id === item.id);
    const actions = contacts.filter(c => ids.has(c.collection_case_id) &&
      (c.outcome !== "note" || (!followup && c.channel !== "system")));
    const action = actions.find(c => c.collection_case_id === item.id);
    const patient = actions[0];
    const hasContact = !!patient || cases.some(r => ids.has(r.id) && r.status !== "pending_contact");
    const protested = cases.some(r => r.id === patient?.collection_case_id && r.status === "protested");
    const data = {
      collection_case_id: item.id, latest_interaction: own[0] ?? null, has_patient_contact: hasContact,
      last_action_outcome: action?.outcome ?? null, last_action_next_at: action?.next_action_at ?? null,
      patient_contact_outcome: protested ? null : patient?.outcome ?? null,
    };
    if (!followup) return data;
    const last = own.find(c => c.performed_by && channels.includes(c.channel) && attempts.includes(c.outcome));
    return { ...data, last_collection: last ? {
      id: last.id, collection_case_id: last.collection_case_id, performed_by: last.performed_by,
      channel: last.channel, outcome: last.outcome, occurred_at: last.occurred_at,
    } : null };
  }
  const notices: Row[] = [];
  const agreements = new Map<string, Renegotiation>();
  const sent = new Map<number,string>();
  const signatures = new Map<number,string>();
  const patients: Row[] = units.map(u => ({
    id: u.id, patient_unit_id: u.id, patient_id: u.id, unit_id: u.id, full_name: "Paciente Beta " + u.id,
    unit_name: u.name, treatment: "Teste", plan_amount: 500, settlement_state: "open", payment_method: "boleto",
  }));
  const professionals: Row[] = units.map(u => ({ id: u.id, unit_id: u.id, name: "Profissional Beta " + u.id, archived_at: null }));
  const rules: Row[] = units.map(u => ({ id: u.id, professional_id: u.id, unit_id: u.id, mode: "daily", effective_from: "2026-01-01", daily_cents: 40000, price_items: [] }));
  const attendance: Row[] = units.map(u => ({
    id: u.id, unit_id: u.id, professional_id: u.id, work_date: today, status: "validated", service_kind: "daily",
    professional_signed: true, finance_signed: true, amount_cents: 40000, revision: 1, priced_items: [], approved_at: null,
  }));
  const tables: Record<string, Row[]> = {
    units, patients, financial_tasks: tasks, profiles: [],
    invoice_queue: units.map(u => ({
      id: u.id, patient_name: "Paciente Beta " + u.id, unit_name: u.name, competence: today, status: "issued",
      frequency: "monthly", issued_amount: 150, invoice_issued_at: stamp, scheduled_issue_date: today,
    })),
    collection_interactions: contacts, collection_cases: cases,
    professional_pay_profiles: professionals, professional_pay_rules: rules,
    professional_attendance: attendance, professional_attendance_history: [],
    installments: units.map(u => ({ id: u.id, due_date: today, expected_amount: 150 })),
  };

  return async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const name = url.pathname.split("/").pop() || "";
    const method = options?.method || "GET";
    if (url.origin !== "https://beta.lyvra.invalid") return unavailable();
    if (url.pathname.startsWith("/storage/v1/object/invoice-delivery-proofs/")) return Response.json({ Key: "beta" });
    if (!url.pathname.startsWith("/rest/v1/")) return unavailable();
    const args = typeof options?.body === "string" ? JSON.parse(options.body) : {};
    const selected = units.filter(u => !args.p_unit_code || args.p_unit_code === u.code);
    const inUnit = (r: Row) => selected.some(u => r.unit_id === u.id);
    if (!url.pathname.startsWith("/rest/v1/rpc/")) {
      if (!Object.hasOwn(tables, name)) return unavailable();
      const rows = tables[name].filter(row => Array.from(url.searchParams).every(([key, value]) => {
        if (value.startsWith("eq.")) return String(row[key]) === value.slice(3);
        if (value.startsWith("in.(")) return value.slice(4,-1).split(",").includes(String(row[key]));
        if (value.startsWith("gte.")) return String(row[key]) >= value.slice(4);
        if (value.startsWith("lte.")) return String(row[key]) <= value.slice(4);
        if (value.startsWith("lt.")) return String(row[key]) < value.slice(3);
        return true;
      }));
      if (method === "PATCH" && name === "financial_tasks") {
        for (const row of rows) Object.assign(row, args);
        return new Response(null, { status: 204 });
      }
      if (method !== "GET") return unavailable();
      const single = new Headers(options?.headers).get("accept")?.includes("object+json");
      return Response.json(single ? rows[0] || null : rows.slice(0, Number(url.searchParams.get("limit") || 500)));
    }

    switch (name) {
      case "annual_arrears": return annualArrearsBeta(args.p_year,localDay());
      case "accounts_payable": return payables(args, localDay());
      case "finance_routines": return routines(args, localDay());
      case "collection_goals": return goalsBeta(args.p_unit_code);
      case "collection_review": {
        const item = cases.find(c=>inUnit(c) && c.id===args.p_case_id && active(c) && c.is_eligible && c.source_verified_at);
        if (!item) return unavailable();
        return reviews(item.id, args.p_register===true, localDay());
      }
      case "monthly_dre":
      case "monthly_closing":
      case "set_month_basis":
        return monthlyClosing(name, args, selected.length === 1 ? selected[0] : undefined, localDay());
      case "get_professional_pay_units": return Response.json(units);
      case "get_pending_professional_pay_approvals":
        return Response.json(attendance.filter(r => inUnit(r) && r.status === "validated" && !r.approved_at)
          .map(r => ({ ...r, professional_name: professionals.find(p => p.id === r.professional_id)?.name,
            unit_name: units.find(u => u.id === r.unit_id)?.name })));
      case "approve_professional_attendance": {
        const row = attendance.find(r => r.id === args.p_attendance_id);
        if (!row) return unavailable();
        row.approved_at = stamp;
        return Response.json(true);
      }
      case "record_professional_attendance_signature": {
        const existing = attendance.find(r => r.professional_id === args.p_professional_id && r.work_date === args.p_work_date);
        if (existing && existing.status !== "pending") return unavailable();
        const id = Number(existing?.id || attendance.length + 1);
        const row = { id, unit_id: args.p_unit_id, professional_id: args.p_professional_id, work_date: args.p_work_date,
          professional_signed: true, tablet_signed_at: stamp, status: "pending", service_kind: "daily",
          priced_items: [], revision: Number(existing?.revision ?? 0) + 1 };
        if (existing) Object.assign(existing, row);
        else attendance.push(row);
        signatures.set(id, args.p_signature_data_url);
        return Response.json(id);
      }
      case "get_professional_attendance_signature":
        return Response.json(signatures.get(args.p_attendance_id) ?? null);
      case "save_professional_attendance": {
        const change = args.p_input;
        const row = attendance.find(r => r.professional_id === change.professional_id && r.work_date === change.work_date);
        const status = new Map([["validate","validated"],["pay","paid"],["cancel","cancelled"]]).get(args.p_action) || "pending";
        const next = { ...row, ...change, id: row?.id || attendance.length + 1, status, unit_id: args.p_unit_id,
          service_kind: row?.service_kind || "daily", approved_at: status === "paid" ? stamp : null,
          amount_cents: change.amount_cents ?? rules.find(r => r.professional_id === change.professional_id)?.daily_cents,
          revision: change.revision + 1 };
        if (row) Object.assign(row,next);
        else attendance.push(next);
        return Response.json(next.id);
      }
      case "save_professional_pay_rule": {
        const change = args.p_input;
        const id = change.professional_id ?? professionals.length + 1;
        if (!change.professional_id) professionals.push({ id, unit_id: args.p_unit_id, name: change.name, archived_at: null });
        rules.unshift({ ...change, id: rules.length + 1, unit_id: args.p_unit_id, professional_id: id });
        return Response.json(id);
      }
      case "set_professional_pay_profile_archived": {
        const row = professionals.find(p => p.id === args.p_professional_id);
        if (!row) return unavailable();
        row.archived_at = args.p_archived ? stamp : null;
        return Response.json(true);
      }
      case "get_checkout_review": {
        const items = checkouts.filter(c => selected.some(u => u.code === c.unit_code));
        return Response.json({ units: selected.map(u => ({ ...u, since: today, updated_at: stamp, last_error: false })),
          items, total: items.length });
      }
      case "record_checkout_review": {
        const row = checkouts.find(c => c.id === args.p_id);
        if (!row || row.revision !== args.p_revision) return unavailable();
        if (args.p_field === "stage") row.stage = args.p_value;
        else if (args.p_field === "contract") row.contract = args.p_value;
        else return unavailable();
        row.revision++;
        return Response.json({ ok: true });
      }
      case "get_patient_terminations":
        return Response.json({ units: selected, rows: Array.from(terminations.values()).filter(inUnit) });
      case "save_patient_termination": {
        const row = { ...args.p_record, revision: args.p_record.revision + 1 };
        terminations.set(row.id, row);
        return Response.json(row);
      }
      case "get_patient_directory_page": {
        const rows = patients.filter(p => inUnit(p) && String(p.full_name).toLowerCase().includes(args.p_query.toLowerCase())
          && (args.p_status === "all" || args.p_status === p.settlement_state));
        return Response.json(rows.map(r => ({ ...r, total_count: rows.length })));
      }
      case "import_patients": {
        const id = patients.length + 1;
        const row = args.p_rows[0];
        patients.push({ id, patient_unit_id: id, patient_id: id, unit_id: selected[0].id, unit_name: selected[0].name,
          full_name: row.name, treatment: row.treatment, payment_method: row.paymentMethod,
          settlement_state: "open", plan_amount: row.planAmountCents / 100 });
        return Response.json([{ error_count: 0 }]);
      }
      case "get_collection_portfolio_page": {
        if (!["one", "multiple"].includes(args.p_portfolio)) return unavailable();
        const open = cases.filter(r => active(r) && (args.p_unit_code === "todas" || inUnit(r)));
        const rows = open.map(r => ({ ...r, overdue_count: open.filter(s => siblings(r, s)).length }));
        return Response.json(rows.filter(r => r.id > (args.p_after_id ?? 0) &&
          (r.overdue_count === 1) === (args.p_portfolio === "one")).slice(0, Math.min(300, Math.max(1, args.p_limit ?? 300))));
      }
      case "get_collection_followup":
      case "get_collection_contact_context": {
        const followup = name === "get_collection_followup";
        if (!Array.isArray(args.p_case_ids) ||
          (followup && (args.p_case_ids.length > 500 || args.p_case_ids.some(Array.isArray)))) {
          return Response.json({ code: "22023", message: "Consulte até 500 boletos por vez." }, { status: 400 });
        }
        const requested = new Set(args.p_case_ids.slice(0, 500));
        return Response.json(cases.filter(r => inUnit(r) && requested.has(r.id) && (!followup || (active(r) && r.is_eligible)))
          .map(r => context(r, followup)));
      }
      case "get_clinicorp_case_verification": {
        const item = cases.find(r => inUnit(r) && r.id === args.p_case_id);
        if (!item) return unavailable();
        if (!active(item)) return Response.json({ state: "closed" });
        return Response.json({ state: "ready", open_amount: item.open_amount, due_date: item.due_date, valid_for_ms: 300000 });
      }
      case "register_collection_interaction": {
        const item = cases.find(r => inUnit(r) && r.id === args.p_case_id);
        const channel = args.p_channel === undefined ? "call" : args.p_channel;
        if (!item?.is_eligible || !active(item) || !(channels.includes(channel) || (channel==="system" && args.p_outcome==="protest")) ||
            !["contact", "no_contact", "promise", "negotiation", "payment", "note", "protest", "renegotiated"].includes(args.p_outcome)
            || typeof args.p_notes !== "string" || args.p_notes.trim().length < 2) return unavailable();
        return Response.json(register(item, channel, args.p_outcome, args.p_notes.trim(), args.p_next_action_at ?? null));
      }
      case "get_collection_notices": return Response.json(notices.filter(inUnit));
      case "record_collection_notice": {
        const item = cases.find(c => inUnit(c) && c.id === args.p_case_id);
        if (!item?.is_eligible || !active(item)) return unavailable();
        if (args.p_kind === "protested") register(item, "system", "protest", args.p_note ?? "Protesto confirmado.", null);
        notices.push({ id: notices.length + 1, unit_id: item.unit_id, case_id: item.id, patient_id: item.patient_id,
          author: "Equipe Beta", occurred_at: stamp, kind: args.p_kind, note: args.p_note, channel: args.p_channel });
        return Response.json(notices.length);
      }
      case "get_renegotiation_alerts": return Response.json({ late: 0, cases: {} });
      case "get_renegotiations": return Response.json({ rows: [...agreements.values()].filter(a => a.revision > 0 && selected.some(u => u.code === a.unitCode)), today });
      case "get_renegotiation": {
        const item = cases.find(c => "c:" + c.id === args.p_id);
        if (!item) return unavailable();
        const row = agreements.get(args.p_id) || {
          id: args.p_id, revision: 0, patient: item.patient_name, patientKey: String(item.patient_id), unit: item.unit_name,
          unitCode: item.unit_code!, responsible: "Equipe Beta", day: today, promised: null, original: 150, count: 1,
          offered: null, received: 0, status: "negotiating", late: 0, review: false, reason: null, parts: [], canEdit: true,
        };
        const choices = cases.filter(r => siblings(item, r) && active(r)).map(r => ({
          id: String(r.id), caseId: r.id, amount: Number(r.open_amount), due: r.due_date, paidDay: null, state: "open", blocked: false,
        }));
        agreements.set(row.id,row);
        return Response.json({ row, choices, originals: choices.filter(c => c.caseId === item.id), events: [], today });
      }
      case "save_renegotiation": {
        const row = agreements.get(args.p_id);
        const change: AgreementChange = args.p_change;
        if (!row || (change.action !== "contact" && change.action !== "close")) return unavailable();
        if (change.action === "contact") {
          const item = cases.find(c => "c:" + c.id === row.id && inUnit(c));
          const channel = change.channel === undefined ? "call" : change.channel;
          if (!item?.is_eligible || !active(item) || !channels.includes(channel) ||
            typeof change.note !== "string" || change.note.trim().length < 3 ||
            (change.originals && (change.originals.length !== 1 || change.originals[0] !== String(item.id)))) return unavailable();
          register(item, channel, "negotiation", change.note.trim(), null);
        }
        row.revision++;
        row.offered = change.offered ?? row.offered;
        row.promised = change.promised ?? row.promised;
        if (change.action === "close") {
          row.status = "waiting";
          row.parts = (change.parts || []).map((p,i) => ({ ...p, number: i + 1, paidDay: null, received: 0, manual: false, overdue: false, review: !p.id }));
        }
        return Response.json(row.id);
      }
      case "get_collection_analytics": {
        const from = args.p_date_from ?? today.slice(0, 8) + "01", to = args.p_date_to ?? today;
        const pending = cases.filter(r => inUnit(r) && active(r) && r.is_eligible && r.due_date >= from && r.due_date <= to);
        const amount = (rows: CollectionPortfolioRow[]) => rows.reduce((sum, r) => sum + Number(r.open_amount), 0);
        const aging = ["Até 30 dias", "31 a 60 dias", "61 a 90 dias", "Mais de 90 dias"].map((label, bucket) => {
          const rows = pending.filter(r => r.due_date < localDay(-30 * bucket) &&
            (bucket === 3 || r.due_date >= localDay(-30 * (bucket + 1))));
          return { label, count: rows.length, amount: amount(rows) };
        });
        const monthly = [];
        const cursor = new Date(from.slice(0, 7) + "-01T00:00:00Z");
        while (Number.isFinite(cursor.getTime()) && cursor.toISOString().slice(0, 10) <= to && monthly.length < 12) {
          const month = cursor.toISOString().slice(0, 7);
          const bills = pending.filter(r => r.due_date.startsWith(month));
          monthly.push({ month, pending: amount(bills), pendingCount: bills.length, renegotiated: 0,
            renegotiatedCount: 0, received: 0, receivedCount: 0 });
          cursor.setUTCMonth(cursor.getUTCMonth() + 1);
        }
        return Response.json({ period: { from, to }, generatedAt: stamp, monthly, aging,
          pending: { amount: amount(pending), count: pending.length, unverifiedCount: 0, oldestVerifiedAt: pending.length ? stamp : null },
          renegotiated: { amount: 0, count: 0, historicalCount: 0 }, received: { amount: 0, count: 0, unverifiedCount: 0 },
        });
      }
      case "get_fiscal_paid_boleto_queue":
        return Response.json(selected.map(u => ({
          patient_name: "Paciente Beta " + u.id, unit_name: u.name, unit_id: u.id, installment_id: u.id,
          due_date: today, paid_at: today, paid_amount: 150, invoice_status: "issued", invoice_id: "beta-" + u.id,
          invoice_issued_at: stamp, sent_at: sent.has(u.id) ? stamp : null, total_count: selected.length,
        })).filter(r => args.p_status === "all" || args.p_status === "issued" || (args.p_status === "sent" && r.sent_at)));
      case "register_invoice_delivery": sent.set(args.p_installment_id, args.p_proof_path); return Response.json(true);
      case "get_invoice_delivery_history":
        return Response.json(sent.has(args.p_installment_id) ? [{ sent_at: stamp, sent_by_name: "Equipe Beta",
          invoice_id: "beta-" + args.p_installment_id, proof_path: sent.get(args.p_installment_id) }] : []);
      case "get_boleto_reminder_payers":
        return Response.json(tasks.map(t => ({ task_id: t.id, payer_first_name: "Beta", payer_phone_last4: "0000" })));
      case "get_whatsapp_reminder_readiness":
        return Response.json(selected.map(u => ({ ...u, templateName: "beta", canTest: false, templateApproved: false })));
      case "get_boleto_reminder_preflight":
        return Response.json({ available: true, eligiblePreview: 0, missingPhone: 0, sourceUnverified: 0, excluded: selected.length });
      case "get_clinicorp_collection_reconciliation": return Response.json({ available: false, reason: "Integração desativada no modo beta." });
      case "get_collection_payment_returns":
      case "get_payment_reminder_daily_schedule":
      case "get_payment_reminder_dispatch_overview":
      case "get_payment_reminder_payer_reviews":
      case "get_renegotiation_patients":
      case "get_professional_procedure_prices": return Response.json([]);
      default: return unavailable();
    }
  };
}
