import { classifyTemplate } from "../whatsapp-reminder-template-check/template.ts";

const GRAPH = "https://graph.facebook.com/v25.0";

export type ReminderCredentials = {
  waba_id: string;
  phone_number_id: string;
  token_cipher: string;
  token_iv: string;
  template_name: string;
  template_language: string;
};

function decode(value: string) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

export async function openReminderToken(key: string, credentials: ReminderCredentials) {
  const secret = await crypto.subtle.importKey("raw", decode(key), "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(credentials.token_iv) }, secret, decode(credentials.token_cipher),
  );
  return new TextDecoder().decode(plaintext);
}

export async function confirmApprovedTemplate(credentials: ReminderCredentials, token: string) {
  const url = new URL(`${GRAPH}/${credentials.waba_id}/message_templates`);
  url.searchParams.set("name", credentials.template_name);
  url.searchParams.set("language", credentials.template_language);
  url.searchParams.set("fields", "name,language,status,parameter_format,components");
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error", signal: AbortSignal.timeout(8000),
  });
  const payload = await response.json();
  return response.ok && Array.isArray(payload?.data) && !payload.paging?.next &&
    classifyTemplate(payload.data, credentials.template_name, credentials.template_language) === "approved";
}

export function reminderPayload(
  credentials: ReminderCredentials, recipient: string, requestId: string, mediaId: string, firstName: string,
) {
  return {
    messaging_product: "whatsapp", recipient_type: "individual", to: recipient,
    type: "template", biz_opaque_callback_data: requestId,
    template: {
      name: credentials.template_name, language: { code: credentials.template_language },
      components: [
        { type: "header", parameters: [{ type: "image", image: { id: mediaId } }] },
        { type: "body", parameters: [{ type: "text", text: firstName }] },
      ],
    },
  };
}

export function reminderTestPayload(
  credentials: ReminderCredentials, recipient: string, requestId: string, mediaId: string,
) {
  return reminderPayload(credentials, recipient, requestId, mediaId, "Equipe");
}

type Submission = { status: "accepted" | "failed" | "unconfirmed"; messageId?: string; errorCode?: string };

export async function submitReminder(
  credentials: ReminderCredentials, token: string, recipient: string, requestId: string, mediaId: string, firstName: string,
  request: typeof fetch = fetch,
): Promise<Submission> {
  try {
    const response = await request(`${GRAPH}/${credentials.phone_number_id}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(reminderPayload(credentials, recipient, requestId, mediaId, firstName)),
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
    const payload = await response.json().catch(() => null);
    const id = payload?.messages?.[0]?.id;
    if (response.ok && typeof id === "string" && /^wamid\.[A-Za-z0-9+/=_-]{1,300}$/.test(id)) {
      return { status: "accepted", messageId: id };
    }
    const code = payload?.error?.code;
    if (response.status >= 400 && response.status < 500 && Number.isInteger(code) && code > 0) {
      return { status: "failed", errorCode: `meta_${code}` };
    }
  } catch {
    // A timeout can occur after acceptance. Do not retry the provider request.
  }
  return { status: "unconfirmed", errorCode: "submission_unconfirmed" };
}

export function submitReminderTest(
  credentials: ReminderCredentials, token: string, recipient: string, requestId: string, mediaId: string,
  request: typeof fetch = fetch,
): Promise<Submission> {
  return submitReminder(credentials, token, recipient, requestId, mediaId, "Equipe", request);
}

export function internalRecipient(phone: unknown, sender: unknown) {
  if (typeof phone !== "string" || typeof sender !== "string") return null;
  const normalized = phone.replace(/\D/g, "");
  return /^55[1-9]\d[2-9]\d{7,8}$/.test(normalized) && normalized !== sender.replace(/\D/g, "") ? normalized : null;
}
