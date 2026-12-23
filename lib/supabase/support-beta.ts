import { createMonthlyBeta } from "./monthly-beta.ts";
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

// A new instance lives for one preview document. There is no network fallback
// and no production key. Unknown operations fail instead of simulating success.
export function createBetaFetch(): typeof fetch {
  const today = localDay();
  const stamp = new Date().toISOString();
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
  const cases: CollectionPortfolioRow[] = units.flatMap(u => [1, 2, 3].map(i => ({
    id: u.id * 10 + i, unit_id: u.id, unit_name: u.name, unit_code: u.code,
    patient_id: u.id * 10 + Math.min(i, 2), patient_name: "Paciente Beta " + u.id + (i === 1 ? "A" : "B"),
    phone: null, installment_id: u.id * 10 + i, installment_number: i, open_amount: 150,
    due_date: localDay(-10 * i), eligible_at: localDay(-10 * i + 5), is_eligible: true, overdue_count: i === 1 ? 1 : 2,
    status: "pending_contact", installment_status: "open", source_verified_at: stamp, updated_at: stamp,
    responsible_user_id: null, responsible_name: "Equipe Beta", next_action_at: null, notes: null, protested_at: null,
  })));
  const terminations = new Map<string, Termination>();
  const contacts: Row[] = [];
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
      case "get_collection_portfolio_page":
        return Response.json(cases.filter(r => inUnit(r) && r.status !== "closed" && (r.overdue_count === 1) === (args.p_portfolio === "one")));
      case "get_collection_contact_context":
        return Response.json(args.p_case_ids.map((id: number) => {
          const c = contacts.find(r => r.collection_case_id === id);
          return { collection_case_id: id, latest_interaction: c ?? null, has_patient_contact: Boolean(c),
            last_action_outcome: c?.outcome, last_action_next_at: c?.next_action_at, patient_contact_outcome: c?.outcome };
        }));
      case "get_clinicorp_case_verification":
        return Response.json({ state: "ready", open_amount: 150, due_date: cases.find(r => r.id === args.p_case_id)?.due_date, valid_for_ms: 300000 });
      case "register_collection_interaction":
        contacts.unshift({ id: contacts.length + 1, collection_case_id: args.p_case_id, occurred_at: new Date().toISOString(),
          notes: args.p_notes, next_action_at: args.p_next_action_at, outcome: args.p_outcome, channel: "call", performed_by: "beta" });
        return Response.json(contacts.length);
      case "get_collection_notices": return Response.json(notices.filter(inUnit));
      case "record_collection_notice": {
        const item = cases.find(c => c.id === args.p_case_id);
        if (!item) return unavailable();
        notices.push({ id: notices.length + 1, unit_id: item.unit_id, case_id: item.id, patient_id: item.patient_id,
          author: "Equipe Beta", occurred_at: stamp, kind: args.p_kind, note: args.p_note, channel: args.p_channel });
        return Response.json(notices.length);
      }
      case "get_renegotiation_alerts": return Response.json({ late: 0 });
      case "get_renegotiations": return Response.json({ rows: [...agreements.values()].filter(a => a.revision > 0 && selected.some(u => u.code === a.unitCode)), today });
      case "get_renegotiation": {
        const item = cases.find(c => "c:" + c.id === args.p_id);
        if (!item) return unavailable();
        const row = agreements.get(args.p_id) || {
          id: args.p_id, revision: 0, patient: item.patient_name, patientKey: String(item.patient_id), unit: item.unit_name,
          unitCode: item.unit_code!, responsible: "Equipe Beta", day: today, promised: null, original: 150, count: 1,
          offered: null, received: 0, status: "negotiating", late: 0, review: false, reason: null, parts: [], canEdit: true,
        };
        const choices = cases.filter(r => r.patient_id === item.patient_id).map(r => ({
          id: String(r.id), caseId: r.id, amount: 150, due: r.due_date, paidDay: null, state: "open", blocked: false,
        }));
        agreements.set(row.id,row);
        return Response.json({ row, choices, originals: choices.filter(c => c.caseId === item.id), events: [], today });
      }
      case "save_renegotiation": {
        const row = agreements.get(args.p_id);
        const change: AgreementChange = args.p_change;
        if (!row || (change.action !== "contact" && change.action !== "close")) return unavailable();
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
        const count = selected.length * 3;
        return Response.json({ period: { from: args.p_date_from, to: args.p_date_to }, generatedAt: stamp,
          pending: { amount: 150 * count, count, unverifiedCount: 0, oldestVerifiedAt: stamp },
          renegotiated: { amount: 0, count: 0, historicalCount: 0 }, received: { amount: 0, count: 0, unverifiedCount: 0 },
          monthly: [{ month: args.p_date_to.slice(0,7), pending: 150 * count, pendingCount: count,
            renegotiated: 0, renegotiatedCount: 0, received: 0, receivedCount: 0 }],
          aging: [{ label: "Até 30 dias", amount: count * 150, count }] });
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
