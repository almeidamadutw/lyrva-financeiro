import type { SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { ReminderImageError, uploadReminderImage } from "./media.ts";
import { confirmApprovedTemplate, internalRecipient, openReminderToken, submitReminderTest, type ReminderCredentials } from "./provider.ts";
const IMAGE_BUCKET = "whatsapp-reminder-media";
const IMAGE_PATH = "lembrete-vencimento.png";

export async function runInternalTest(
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
