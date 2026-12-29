import { createHash } from "node:crypto";
import { createClient } from "npm:@supabase/supabase-js@2.113.0";
import { app, identity, nativeClaims, opaque, record, seal, unseal, type HubIdentity } from "../_shared/lyvra-hub-protocol.ts";

const hubOrigin = "https://cc-one-hub.vercel.app";

function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function adminSecret() {
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret) throw new Error("Credenciais do LYVRA indisponíveis.");
  return secret;
}

function client(key: string) {
  return createClient(Deno.env.get("SUPABASE_URL")!, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: "error", signal: init?.signal ?? AbortSignal.timeout(12000) }) },
  });
}

function publicClient() {
  const key = Deno.env.get("SUPABASE_ANON_KEY") || JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}").default;
  if (!key || typeof key !== "string") throw new Error("Credenciais públicas indisponíveis.");
  return client(key);
}

async function callHub(action: "exchange" | "introspect", body: object, bearer: string) {
  const url = new URL("/api/hub", hubOrigin);
  url.searchParams.set("action", action);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: bearer },
    body: JSON.stringify({ ...body, app }),
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
  });
  return response.ok ? record(await response.json()) : null;
}

function profileInput({ user, grant }: HubIdentity) {
  return {
    p_account: user.id, p_subject: grant.subject, p_role: grant.role, p_units: grant.units,
    p_area: grant.provision?.area ?? null, p_new: grant.provision?.kind === "new",
  };
}

async function openNativeSession(value: HubIdentity, token: string) {
  const { grant, user } = value;
  const secret = adminSecret();
  const admin = client(secret);
  const input = profileInput(value);

  if (input.p_new) {
    const { data: prepared, error } = await admin.rpc("lyvra_hub_prepare_profile", { ...input, p_name: user.displayName });
    if (error || prepared !== true) return null;
  }

  let { data: { user: native } } = await admin.auth.admin.getUserById(grant.subject);
  if (input.p_new) {
    const email = "hub-" + grant.subject + "@acesso.lyvra.invalid";
    if (!native) {
      await admin.auth.admin.createUser({
        id: grant.subject, email, email_confirm: true, app_metadata: { lyvra_hub_account: user.id },
      });
      ({ data: { user: native } } = await admin.auth.admin.getUserById(grant.subject));
    }
    if (native?.email !== email || native.app_metadata.lyvra_hub_account !== user.id) return null;
  }

  const { data: allowed, error: scopeError } = await admin.rpc("lyvra_hub_validate_identity", input);
  if (scopeError || allowed !== true || !native?.email || native.id !== grant.subject) return null;

  // Exchange the hashed token locally. No e-mail or native refresh token leaves this function.
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email: native.email });
  if (linkError || link.user.id !== native.id || !link.properties.hashed_token) return null;
  const { data: verified, error: verifyError } = await publicClient().auth.verifyOtp({
    token_hash: link.properties.hashed_token, type: "email",
  });
  const accessToken = verified.session?.access_token;
  if (verifyError || verified.user?.id !== native.id || !accessToken) return null;
  const claims = nativeClaims(accessToken);
  if (!claims || claims.subject !== grant.subject) return null;

  const expiresAt = Math.min(claims.expiresAt, value.expiresAt);
  const { data: registered, error: registerError } = await admin.rpc("lyvra_hub_register_session", {
    ...input, p_session: claims.sessionId, p_expires: new Date(expiresAt).toISOString(),
    p_token: digest(token), p_credential: seal(accessToken, secret),
  });
  return !registerError && registered === true ? { expiresAt } : null;
}

function respond(value: object, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return respond({}, 405);
  const bearer = request.headers.get("Authorization");
  if (!bearer || !/^Bearer [!-~]{32,10000}$/.test(bearer)) return respond({}, 401);
  if (Number(request.headers.get("content-length")) > 2048) return respond({}, 413);
  try {
    const text = await request.text();
    if (text.length > 2048) return respond({}, 413);
    const body = record(JSON.parse(text));
    if (!body) return respond({}, 400);
    if (body.action === "exchange") {
      if (typeof body.code !== "string" || !opaque.test(body.code) ||
          typeof body.verifier !== "string" || !opaque.test(body.verifier)) return respond({}, 400);
      const response = await callHub("exchange", { code: body.code, verifier: body.verifier }, bearer);
      const current = identity(response);
      if (!current || typeof response?.token !== "string" || !opaque.test(response.token)) return respond({}, 403);
      const native = await openNativeSession(current, response.token);
      return native ? respond({ token: response.token, expiresAt: native.expiresAt }) : respond({}, 403);
    }
    const payablesRpc = body.action === "sorocaba-beta" ? "get_sorocaba_payables_beta"
      : body.action === "salto-beta" ? "get_salto_payables_beta" : null;
    if (body.action !== "introspect" && body.action !== "close" && !payablesRpc) return respond({}, 400);
    if (typeof body.token !== "string" || !opaque.test(body.token)) return respond({}, 400);
    const current = identity(await callHub("introspect", { token: body.token }, bearer));
    if (!current || (payablesRpc && current.user.isSupport !== true)) return respond({}, 403);
    const secret = adminSecret();
    const admin = client(secret);
    const tokenDigest = digest(body.token);
    if (body.action === "close") {
      const { error } = await admin.rpc("lyvra_hub_close_session", { p_token: tokenDigest });
      return respond({}, error ? 503 : 200);
    }
    const { data: encrypted, error } = await admin.rpc("lyvra_hub_read_session", {
      ...profileInput(current), p_token: tokenDigest,
    });
    if (error || typeof encrypted !== "string") return respond({}, 403);
    const accessToken = unseal(encrypted, secret);
    const native = accessToken && nativeClaims(accessToken);
    if (!native || native.subject !== current.grant.subject) return respond({}, 403);
    if (payablesRpc) {
      const { data: position, error: readError } = await admin.rpc(payablesRpc, {
        p_subject: native.subject, p_session: native.sessionId, p_token: tokenDigest,
      });
      if (readError || !position) return respond({}, readError?.code === "42501" ? 403 : 503);
      return respond({ position });
    }
    return respond({ accessToken, subject: native.subject, isSupport: current.user.isSupport });
  } catch {
    return respond({}, 503);
  }
});
