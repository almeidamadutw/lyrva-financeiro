import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { deliveryUpdate, metaAccountId, metaMessageId, object, rows, verifyMetaSignature } from "./delivery.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function text(body: string, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

Deno.serve(async (req) => {
  if (!SUPABASE_URL || !SERVICE_ROLE) return json({ ok: false }, 503);
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");

    const { data: secret, error } = await admin
      .from("system_secrets")
      .select("secret")
      .eq("key", "whatsapp_webhook_verify_token")
      .maybeSingle();

    if (error || !secret?.secret) return text("verification unavailable", 503);
    if (mode === "subscribe" && token === secret.secret && challenge) return text(challenge);
    return text("forbidden", 403);
  }

  if (req.method !== "POST") return json({ ok: false }, 405);
  const appSecret = Deno.env.get("META_APP_SECRET") ?? "";
  if (!appSecret) return json({ ok: false }, 503);

  const rawBody = await req.arrayBuffer();
  if (!await verifyMetaSignature(appSecret, rawBody, req.headers.get("x-hub-signature-256"))) {
    return json({ ok: false }, 403);
  }

  let payload;
  try {
    payload = object(JSON.parse(new TextDecoder().decode(rawBody)));
  } catch {
    return json({ ok: false, message: "invalid json" }, 400);
  }
  if (payload.object !== "whatsapp_business_account") return json({ ok: true });

  try {
    const receivedAt = new Date().toISOString();
    for (const entry of rows(payload.entry)) {
      const wabaId = metaAccountId(entry.id);
      for (const change of rows(entry.changes)) {
        const value = object(change.value);
        const metadata = object(value.metadata);
        const phoneNumberId = metaAccountId(metadata.phone_number_id);

        let unitId = null;
        if (wabaId && phoneNumberId) {
          const { data: connection, error } = await admin
            .from("integration_connections")
            .select("unit_id")
            .eq("provider", "whatsapp")
            .eq("non_secret_config->>waba_id", wabaId)
            .eq("non_secret_config->>phone_number_id", phoneNumberId)
            .maybeSingle();
          if (error) throw error;
          unitId = connection?.unit_id ?? null;
        }
        const audit = {
          unit_id: unitId,
          phone_number_id: phoneNumberId,
          waba_id: wabaId,
          processed_at: receivedAt,
        };
        const statuses = rows(value.statuses);
        const messages = rows(value.messages);
        const events = [];
        for (const status of statuses) {
          const update = deliveryUpdate(status, receivedAt);
          if (update && unitId && wabaId && phoneNumberId) {
            const statusArgs = {
              p_waba_id: wabaId,
              p_phone_number_id: phoneNumberId,
              p_external_message_id: update.messageId,
              p_status: update.state,
              p_occurred_at: update.occurredAt,
              p_callback_id: update.callbackId,
              p_error_code: update.errorCode,
            };
            const results = await Promise.all([
              admin.rpc("apply_whatsapp_delivery_status", statusArgs),
              admin.rpc("apply_payment_reminder_delivery_status", statusArgs),
            ]);
            if (results.some(({ error }) => error)) throw new Error("delivery_status_unavailable");
          }
          events.push({
            ...audit,
            message_id: metaMessageId(status.id),
            event_type: `status:${update?.state ?? "unknown"}`,
            payload: {
              entry: { id: wabaId },
              change: {
                field: change.field,
                value: { metadata: { phone_number_id: phoneNumberId }, statuses: [status] },
              },
            },
          });
        }
        for (const message of messages) {
          events.push({
            ...audit,
            message_id: metaMessageId(message.id),
            event_type: "message:received",
            payload: { entry, change },
          });
        }
        if (!events.length) {
          events.push({
            ...audit,
            event_type: typeof change.field === "string" ? change.field.slice(0, 100) : "unknown",
            payload: { entry, change },
          });
        }
        const { error } = await admin.from("whatsapp_webhook_events").insert(events);
        if (error) throw error;
      }
    }
    return json({ ok: true });
  } catch {
    return json({ ok: false }, 503);
  }
});
