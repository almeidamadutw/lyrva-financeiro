import type { SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";

const META_APP_SECRET = Deno.env.get("META_APP_SECRET") ?? "";
const ENCRYPTION_KEY = Deno.env.get("META_TOKEN_ENCRYPTION_KEY") ?? "";
const APP_ID = "1609781340894846";
export const GRAPH = "https://graph.facebook.com/v25.0";
export const whatsappOnboardingReady = Boolean(META_APP_SECRET && ENCRYPTION_KEY);

export type WhatsAppResponse = (body: unknown, status: number, origin?: string) => Response;

function isDigits(value: unknown) {
  return typeof value === "string" && /^[0-9]{6,30}$/.test(value);
}
function cleanMessage() {
  return "A Meta não concluiu a conexão. Verifique as permissões e tente novamente.";
}
export async function graph(path: string, token: string) {
  const controller = new AbortController();
  const abort = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(path, { redirect: "error", headers: { authorization: "Bearer " + token, accept: "application/json" }, signal: controller.signal });
    const data = await res.json();
    if (!res.ok) throw new Error("Meta validation failed");
    return data;
  } finally { clearTimeout(abort); }
}
async function seal(token: string) {
  const raw = Uint8Array.from(atob(ENCRYPTION_KEY), c => c.charCodeAt(0));
  if (raw.byteLength !== 32) throw new Error("Invalid encryption key");
  const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token)));
  const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(""));
  return { cipher: encode(encrypted), iv: encode(iv) };
}

export async function completeWhatsAppOnboarding(
  admin: SupabaseClient,
  unit: { id: number; name: string },
  body: Record<string, unknown>,
  send: WhatsAppResponse,
  origin = "",
) {
  const ready = whatsappOnboardingReady;
  if (!ready) return send({ ok: false, message: "Configure primeiro os segredos de integração no Supabase." }, 409, origin);
  const authorizationCode = body.code;
  const session = body.session;
  if (typeof authorizationCode !== "string" || authorizationCode.length < 8 || authorizationCode.length > 2048 ||
      !session || typeof session !== "object" || Array.isArray(session)) {
    return send({ ok: false, message: "Resposta da Meta incompleta." }, 400, origin);
  }
  const event = (session as Record<string, unknown>).event;
  const wabaId = (session as Record<string, unknown>).waba_id;
  const phoneId = (session as Record<string, unknown>).phone_number_id;
  if (event !== "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" || !isDigits(wabaId)) {
    return send({ ok: false, message: "Coexistência não confirmada. Nenhum número foi ativado no LYRVA." }, 409, origin);
  }

  try {
    const oauth = new URL(GRAPH + "/oauth/access_token");
    oauth.searchParams.set("client_id", APP_ID);
    oauth.searchParams.set("client_secret", META_APP_SECRET);
    oauth.searchParams.set("code", authorizationCode);
    // Exchange only on server. Do not print or return access tokens, even on failure.
    const oauthRes = await fetch(oauth, { method: "GET", redirect: "error", signal: AbortSignal.timeout(12000) });
    if (!oauthRes.ok) return send({ ok: false, message: cleanMessage() }, 502, origin);
    const { access_token } = await oauthRes.json();
    if (typeof access_token !== "string" || access_token.length < 16) throw new Error("token missing");

    const phonesResult = await graph(GRAPH + "/" + wabaId + "/phone_numbers?fields=id,display_phone_number,verified_name&limit=100", access_token);
    const phones = Array.isArray(phonesResult.data) ? phonesResult.data : [];
    const matches = phones.filter((p: Record<string, unknown>) => isDigits(p.id) &&
      (!phoneId || p.id === phoneId));
    if (matches.length !== 1) return send({ ok: false,
      message: "A conta possui vários números ou o número retornado não foi confirmado. Nenhum número foi ativado; revise a seleção na Meta."
    }, 409, origin);
    const selected = matches[0];
    const display = String(selected.display_phone_number ?? "");
    if (!display || display.length > 40) throw new Error("missing verified phone");
    const sealed = await seal(access_token);
    const { error: saveError } = await admin.rpc("save_whatsapp_embedded_connection", {
      p_unit_id: unit.id, p_waba_id: wabaId, p_phone_number_id: String(selected.id),
      p_phone_display: display, p_token_cipher: sealed.cipher, p_token_iv: sealed.iv,
      p_signup_event: String(event),
    });
    if (saveError) {
      // Avoid untrusted error details since they may reveal identifiers.
      return send({ ok: false, message: "Não foi possível salvar o vínculo. Confira se o número já está em outra unidade." }, 409, origin);
    }
    return send({ ok: true, status: "pending_internal_test", unit: unit.name, phoneDisplay: display,
      message: "Número identificado com coexistência; envios continuam bloqueados até o teste interno." }, 200, origin);
  } catch {
    return send({ ok: false, message: cleanMessage() }, 502, origin);
  }
}
