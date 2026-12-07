import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { verifyClinicorpCandidates } from "./clinicorp.mjs";
import { parseReminderRequest, reminderDate, runPaymentReminder, type ReminderCandidate } from "./workflow.ts";
import { retryAfterSeconds } from "../clinicorp-financial-sync/source-rate.mjs";
import { uploadReminderImage } from "../whatsapp-reminder-internal-test/media.ts";
import {
  confirmApprovedTemplate, openReminderToken, submitReminder, type ReminderCredentials,
} from "../whatsapp-reminder-internal-test/provider.ts";

const CLINICORP_CREDENTIALS = {
  sorocaba: ["CLINICORP_SOROCABA_USERNAME", "CLINICORP_SOROCABA_TOKEN"],
  salto_de_pirapora: ["CLINICORP_SALTO_USERNAME", "CLINICORP_SALTO_TOKEN"],
} as const;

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
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await admin.rpc(name, args);
      if (error) throw new Error(name);
      return data;
    };
    const scope = { p_unit_code: input.unit, p_day: day };
    const permitted = await rpc("get_payment_reminder_pilot_task", scope);
    const pilotTaskId = Number.isSafeInteger(permitted) && input.taskIds.includes(permitted) ? permitted : null;

    const clinicalRequest: typeof fetch = async (address, init) => {
      if (!await rpc("reserve_payment_reminder_source_read", { p_unit_code: input.unit })) {
        return new Response(null, { status: 429 });
      }
      let response: Response;
      try {
        response = await fetch(address, init);
      } catch (cause) {
        await rpc("record_payment_reminder_source_result", {
          p_unit_code: input.unit, p_status: 0, p_retry_after_seconds: null,
        });
        throw cause;
      }
      const recorded = await rpc("record_payment_reminder_source_result", {
        p_unit_code: input.unit, p_status: response.status,
        p_retry_after_seconds: retryAfterSeconds(response.headers.get("retry-after")),
      });
      if (recorded !== true) throw new Error("source_read_unconfirmed");
      return response;
    };

    const report = await runPaymentReminder(input, pilotTaskId, {
      now: Date.now,
      requestId: () => crypto.randomUUID(),
      list: async () => await rpc("get_payment_reminder_dispatch_candidates", scope) as ReminderCandidate[],
      verify: async candidates => {
        const { data: connection, error } = await admin.from("integration_connections")
          .select("status,non_secret_config").eq("unit_id", unitId).eq("provider", "clinicorp").maybeSingle();
        const subscriberId = connection?.non_secret_config?.subscriber_id;
        const [usernameVar, tokenVar] = CLINICORP_CREDENTIALS[input.unit];
        const username = Deno.env.get(usernameVar)?.trim();
        const token = Deno.env.get(tokenVar)?.trim();
        if (error || connection?.status !== "connected" || typeof subscriberId !== "string" ||
          !subscriberId.trim() || !username || !token) {
          return new Map(candidates.map(candidate => [candidate.task_id, { reason: "source_unavailable" }]));
        }
        return await verifyClinicorpCandidates({
          subscriberId: subscriberId.trim(), username, token, candidates, request: clinicalRequest,
        });
      },
      prepareChannel: async () => {
        const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY");
        if (!encryptionKey || !Deno.env.get("META_APP_SECRET")) throw new Error("channel_unavailable");
        const credentials = await rpc("get_whatsapp_reminder_template_credentials", {
          p_unit_code: input.unit,
        }) as ReminderCredentials | null;
        if (!credentials || !/^\d{6,30}$/.test(credentials.waba_id) ||
          !/^\d{6,30}$/.test(credentials.phone_number_id) || !credentials.template_name ||
          !credentials.template_language) throw new Error("channel_unavailable");
        const token = await openReminderToken(encryptionKey, credentials);
        if (!await confirmApprovedTemplate(credentials, token)) throw new Error("template_not_approved");
        const { data: image } = await admin.storage.from("whatsapp-reminder-media").download("lembrete-vencimento.png");
        if (!image) throw new Error("media_unavailable");
        const mediaId = await uploadReminderImage(image, credentials.phone_number_id, token);
        return {
          wabaId: credentials.waba_id, phoneNumberId: credentials.phone_number_id,
          send: async (recipient, requestId) => {
            const result = await submitReminder(credentials, token, recipient.phone, requestId, mediaId, recipient.firstName);
            return result.status === "failed" ? { ...result, status: "rejected" } : {
              ...result, status: result.status,
            };
          },
        };
      },
      reserve: async (candidate, recipient, requestId, channel) => await rpc("reserve_payment_reminder_dispatch", {
        p_unit_code: input.unit, p_day: day, p_task_id: candidate.task_id, p_request_id: requestId,
        p_requested_by: actorId, p_waba_id: channel.wabaId, p_phone_number_id: channel.phoneNumberId,
        p_payer_phone: recipient.phone, p_payer_first_name: recipient.firstName,
        p_opt_in_confirmed: input.optInConfirmed,
      }) === true,
      save: async (requestId, attempt) => await rpc("advance_payment_reminder_dispatch", {
        p_request_id: requestId, p_status: attempt.status, p_external_message_id: attempt.messageId ?? null,
        p_error_code: attempt.errorCode ?? null,
      }),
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
