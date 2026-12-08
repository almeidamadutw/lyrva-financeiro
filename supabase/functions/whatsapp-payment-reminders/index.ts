import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { parseReminderRequest, reminderDate, runPaymentReminder, type ReminderCandidate } from "./workflow.ts";
import { liveReminderBackends, reminderRpc } from "./live-backends.ts";
import { mayUseLyvraSession } from "../_shared/lyvra-hub-access.ts";

const ORIGINS = new Set([
  "https://lyvrafinanceiro.com.br", "https://www.lyvrafinanceiro.com.br", "https://lyvra-financeiro.vercel.app",
]);

Deno.serve(async request => {
  const origin = request.headers.get("origin");
  const trustedOrigin = origin !== null && ORIGINS.has(origin);
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  });
  if (trustedOrigin) headers.set("Access-Control-Allow-Origin", origin);
  const json = (payload: unknown, status = 200) => Response.json(payload, { status, headers });
  if (origin !== null && !trustedOrigin) return json({ error: "forbidden" }, 403);
  if (request.method === "OPTIONS") return trustedOrigin ? new Response(null, { status: 204, headers }) : json({}, 403);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer) return json({ error: "unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRole) return json({ error: "unavailable" }, 503);
  const admin = createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const { data: auth, error: authError } = await admin.auth.getUser(bearer);
    if (authError || !auth.user) return json({ error: "unauthorized" }, 401);
    if (!await mayUseLyvraSession(bearer)) return json({ error: "unauthorized" }, 401);
    const actorId = auth.user.id;
    const raw = await request.text();
    if (raw.length > 8192) return json({ error: "invalid_request" }, 413);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json({ error: "invalid_request" }, 400); }
    const input = parseReminderRequest(body);
    if (!input) return json({ error: "invalid_request" }, 400);

    const [profile, unit] = await Promise.all([
      admin.from("profiles").select("is_active,role,operational_area").eq("user_id", actorId).maybeSingle(),
      admin.from("units").select("id").eq("code", input.unit).eq("is_active", true).maybeSingle(),
    ]);
    if (!profile.data?.is_active || !unit.data || profile.data.role === "suporte" || profile.data.operational_area === "support" ||
      (!["gestora", "ceo"].includes(profile.data.role) && profile.data.operational_area !== "reminders")) {
      return json({ error: "forbidden" }, 403);
    }
    const unitId = unit.data.id;
    const membership = await admin.from("profile_units").select("unit_id")
      .eq("user_id", actorId).eq("unit_id", unitId).maybeSingle();
    if (!membership.data) return json({ error: "forbidden" }, 403);

    const day = reminderDate();
    const rpc = reminderRpc(admin);
    const scope = { p_unit_code: input.unit, p_day: day };
    const permitted = await rpc("get_payment_reminder_pilot_task", scope);
    const pilotTaskId = typeof permitted === "number" && Number.isSafeInteger(permitted) && input.taskIds.includes(permitted)
      ? permitted : null;

    const report = await runPaymentReminder(input, pilotTaskId, {
      ...liveReminderBackends(admin, rpc, input.unit, unitId),
      now: Date.now,
      requestId: () => crypto.randomUUID(),
      list: async () => await rpc("get_payment_reminder_dispatch_candidates", scope) as ReminderCandidate[],
      reserve: async (candidate, recipient, requestId, channel) => await rpc("reserve_payment_reminder_dispatch", {
        p_unit_code: input.unit, p_day: day, p_task_id: candidate.task_id, p_request_id: requestId,
        p_requested_by: actorId, p_waba_id: channel.wabaId, p_phone_number_id: channel.phoneNumberId,
        p_payer_phone: recipient.phone, p_payer_first_name: recipient.firstName,
        p_opt_in_confirmed: input.optInConfirmed,
      }) === true,
    });

    if (report.status === "send_disabled") return json({ ...report, day, pilotTaskId, history: [] }, 409);
    const history = await rpc("get_payment_reminder_dispatch_status", scope);
    const tasks = new Set(input.taskIds);
    const scopedHistory = Array.isArray(history) ? history.filter(row => tasks.has(row.task_id)).map(row => ({
      task_id: row.task_id, status: row.status, payer_phone_last4: row.payer_phone_last4,
      provider_at: row.provider_at, updated_at: row.updated_at,
    })) : [];
    return json({ ...report, day, pilotTaskId, history: scopedHistory });
  } catch {
    return json({ error: "reminder_operation_unavailable" }, 502);
  }
});
