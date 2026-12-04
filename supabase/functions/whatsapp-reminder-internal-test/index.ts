import { isHubNativeSession } from "../_shared/hub-session.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { ReminderImageError, uploadReminderImage } from "./media.ts";
import { confirmApprovedTemplate, internalRecipient, openReminderToken, submitReminderTest, type ReminderCredentials } from "./provider.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const IMAGE_BUCKET = "whatsapp-reminder-media";
const IMAGE_PATH = "lembrete-vencimento.png";
const ORIGINS = new Set(["https://lyvrafinanceiro.com.br", "https://www.lyvrafinanceiro.com.br", "https://lyvra-financeiro.vercel.app"]);
const UNITS = new Set(["sorocaba", "salto_de_pirapora"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function respond(origin: string, payload: unknown, status = 200) {
  const headers = new Headers({
    "Cache-Control": "no-store", Vary: "Origin",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  });
  if (ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return Response.json(payload, { status, headers });
}

async function runInternalTest(
  admin: SupabaseClient, actorId: string | null, unit: string, action: "status" | "send", requestId?: string,
) {
  const [snapshot, connection, artwork] = await Promise.all([
    admin.rpc("get_whatsapp_reminder_internal_test", { p_unit_code: unit }),
    admin.rpc("get_whatsapp_reminder_template_credentials", { p_unit_code: unit }),
    admin.storage.from(IMAGE_BUCKET).exists(IMAGE_PATH),
  ]);
  if (snapshot.error || connection.error || !snapshot.data) return { ok: false, reason: "unavailable" };

  const credentials = connection.data as ReminderCredentials | null;
  const recipient = internalRecipient(snapshot.data.recipient_phone, snapshot.data.sender_phone);
  const imageReady = artwork.data === true;
  const key = Deno.env.get("META_TOKEN_ENCRYPTION_KEY");
  const ready = Boolean(recipient && imageReady && key && Deno.env.get("META_APP_SECRET") &&
    credentials?.template_name && credentials?.template_language &&
    /^\d{6,30}$/.test(credentials.waba_id) && /^\d{6,30}$/.test(credentials.phone_number_id));
  const state = { ok: true, ready, imageReady, recipientEnding: recipient?.slice(-4) ?? null, test: snapshot.data.test };
  if (action === "status") return state;
  if (!ready || !key || !recipient || !credentials || !requestId) return { ok: false, reason: "not_ready" };

  const readAttempt = async () => {
    const { data, error } = await admin.rpc("get_whatsapp_reminder_internal_test", {
      p_unit_code: unit, p_request_id: requestId,
    });
    if (error) return { ok: false, reason: "unavailable" };
    return data?.test ? { ...state, test: data.test } : { ok: false, reason: "busy" };
  };
  const advance = (from: string, status: string, messageId?: string, errorCode?: string) =>
    admin.rpc("advance_whatsapp_reminder_internal_test", {
      p_request_id: requestId, p_from: from, p_status: status,
      p_external_message_id: messageId ?? null, p_error_code: errorCode ?? null,
    });
  const { data: reserved, error } = await admin.rpc("reserve_whatsapp_reminder_internal_test", {
    p_unit_code: unit, p_request_id: requestId, p_requested_by: actorId,
    p_waba_id: credentials.waba_id, p_phone_number_id: credentials.phone_number_id,
  });
  if (error) return { ok: false, reason: "unavailable" };
  if (!reserved) return await readAttempt();

  let failure = "template_unavailable";
  try {
    const token = await openReminderToken(key, credentials);
    if (!await confirmApprovedTemplate(credentials, token)) {
      await advance("preparing", "failed", undefined, "template_not_approved");
      return await readAttempt();
    }
    failure = "media_unavailable";
    const { data: image } = await admin.storage.from(IMAGE_BUCKET).download(IMAGE_PATH);
    if (!image) throw new Error();
    const media = await uploadReminderImage(image, credentials.phone_number_id, token);
    const submitting = await advance("preparing", "submitting");
    if (submitting.error || !submitting.data) return await readAttempt();

    const result = await submitReminderTest(credentials, token, recipient, requestId, media);
    await advance("submitting", result.status, result.messageId, result.errorCode);
  } catch (error) {
    await advance("preparing", "failed", undefined, error instanceof ReminderImageError ? error.code : failure);
  }
  return await readAttempt();
}

Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return respond(origin, { ok: true }, ORIGINS.has(origin) ? 200 : 403);
  if (request.method !== "POST") return respond(origin, {}, 405);
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return respond(origin, {}, 401);
  if (!SUPABASE_URL || !SERVICE_ROLE) return respond(origin, {}, 503);
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth.user || !await isHubNativeSession(token)) return respond(origin, {}, 401);
  const { data: profile } = await admin.from("profiles").select("role,is_active")
    .eq("user_id", auth.user.id).maybeSingle();
  if (!profile?.is_active || !["suporte", "ceo", "gestora"].includes(profile.role)) return respond(origin, {}, 403);
  const input = await request.json().catch(() => null);
  const action = input?.action;
  const unit = input?.unit_code;
  const requestId = input?.request_id;
  if (!UNITS.has(unit) || (action !== "status" && action !== "send") ||
    (action === "send" && (typeof requestId !== "string" || !UUID.test(requestId)))) return respond(origin, {}, 400);

  if (profile.role === "gestora") {
    const { data: scopedUnit } = await admin.from("units").select("id").eq("code", unit).eq("is_active", true).maybeSingle();
    if (!scopedUnit) return respond(origin, {}, 403);
    const { data: membership } = await admin.from("profile_units").select("unit_id")
      .eq("user_id", auth.user.id).eq("unit_id", scopedUnit.id).maybeSingle();
    if (!membership) return respond(origin, {}, 403);
  }
  return respond(origin, await runInternalTest(admin, auth.user.id, unit, action, requestId));
});
