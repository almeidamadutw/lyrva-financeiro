import type { SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { classifyTemplate } from "../whatsapp-reminder-template-check/template.ts";

function decode(value: string) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function openToken(key: string, cipher: string, iv: string) {
  const secret = await crypto.subtle.importKey("raw", decode(key), "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(iv) }, secret, decode(cipher));
  return new TextDecoder().decode(plaintext);
}

export async function checkTemplate(admin: SupabaseClient, unitCode: string, proposedName?: string) {
  const { data: credentials, error } = await admin.rpc("get_whatsapp_reminder_template_credentials", { p_unit_code: unitCode });
  if (error) return "unavailable";
  const key = Deno.env.get("META_TOKEN_ENCRYPTION_KEY");
  if (!key || !credentials) return "credentials_missing";
  const name = proposedName ?? credentials.template_name;
  const language = proposedName ? "pt_BR" : credentials.template_language;
  if (typeof name !== "string" || !name || typeof language !== "string" || !language) return "not_configured";

  try {
    if (!/^\d{6,30}$/.test(credentials.waba_id)) return "credentials_missing";
    const token = await openToken(key, credentials.token_cipher, credentials.token_iv);
    const url = new URL(`https://graph.facebook.com/v25.0/${credentials.waba_id}/message_templates`);
    url.searchParams.set("name", name);
    url.searchParams.set("language", language);
    url.searchParams.set("fields", "name,language,status,parameter_format,components");
    url.searchParams.set("limit", "100");
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
    });
    if (!response.ok) return "unavailable";
    const payload = await response.json();
    if (!Array.isArray(payload?.data) || payload.paging?.next) return "unavailable";
    return classifyTemplate(payload.data, name, language);
  } catch {
    return "unavailable";
  }
}
