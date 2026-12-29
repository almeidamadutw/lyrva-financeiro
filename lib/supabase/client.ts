import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import type { Code } from "@/lib/payables";
import { projectUrl, publishableKey } from "@/lib/supabase/config";

type HubBrowserSession = { accessToken: string; subject: string; validUntil: number; isSupport: boolean };

let browserClient: SupabaseClient<Database> | undefined;
let hubClient: SupabaseClient<Database> | undefined;
let hubManaged = false;
let betaRequested = false;
let betaClient: SupabaseClient<Database> | undefined;
let betaWorkspace: ReturnType<typeof import("./support-beta").createBetaWorkspace> | undefined;

export function getPayablesRobot(code: Code = "sorocaba") {
  if (!hubManaged || !betaRequested || !betaClient || !betaWorkspace) throw new Error("Beta do suporte necessário.");
  if (code === "salto_de_pirapora") return betaWorkspace.saltoRobot;
  if (code === "sorocaba") return betaWorkspace.robot;
  throw new Error("Unidade inválida.");
}

export const betaSubject = "00000000-0000-4000-8000-000000000001";

export function inSupportBeta() {
  return betaRequested;
}

export async function openSupportBeta() {
  if (!hubManaged) return false;
  betaRequested = true;
  const response = await fetch("/api/hub/session", {
    method: "POST", cache: "no-store", headers: { "X-Lyvra-Mode": "beta" },
  });
  if (!response.ok || (await response.json()).beta !== true) return false;
  if (!betaClient) {
    const { createBetaWorkspace } = await import("./support-beta");
    betaWorkspace ??= createBetaWorkspace();
    betaClient ??= createClient<Database>("https://beta.lyvra.invalid", "beta", {
      global: { fetch: betaWorkspace.betaFetch },
      accessToken: async () => null,
    });
  }
  return true;
}
let cachedHubSession: HubBrowserSession | null = null;
let pendingHubSession: Promise<HubBrowserSession | null> | null = null;

export function getLegacySupabaseBrowserClient() {
  if (betaRequested) throw new Error("Acesso real indisponível no modo beta.");
  if (!browserClient) {
    browserClient = createClient<Database>(projectUrl, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }

  return browserClient;
}

export function configureHubAccess(managed: boolean) {
  if (hubManaged === managed) return;
  hubManaged = managed;
  cachedHubSession = null;
  pendingHubSession = null;
}

export async function getHubBrowserSession() {
  if (betaRequested) return null;
  if (cachedHubSession && cachedHubSession.validUntil > Date.now()) return cachedHubSession;
  if (!pendingHubSession) {
    const request = fetch("/api/hub/session", { method: "POST", cache: "no-store" }).then(async response => {
      if (!response.ok) return null;
      const data = await response.json();
      if (typeof data.accessToken !== "string" || typeof data.subject !== "string" ||
          typeof data.expiresAt !== "number" || data.expiresAt <= Date.now()) return null;
      // The next request checks the Hub again before the database lease expires.
      return {
        accessToken: data.accessToken as string,
        subject: data.subject as string,
        isSupport: data.isSupport === true,
        validUntil: Math.min(Date.now() + 20000, data.expiresAt),
      };
    }).catch(() => null);
    pendingHubSession = request;
    void request.then(session => {
      if (pendingHubSession !== request) return;
      cachedHubSession = session;
      pendingHubSession = null;
    });
  }
  return pendingHubSession;
}

export function getSupabaseBrowserClient() {
  if (betaRequested) {
    if (!betaClient) throw new Error("Aguardando a confirmação do modo beta.");
    return betaClient;
  }
  if (!hubManaged) return getLegacySupabaseBrowserClient();
  hubClient ??= createClient<Database>(projectUrl, publishableKey, {
    accessToken: async () => (await getHubBrowserSession())?.accessToken ?? null,
  });
  return hubClient;
}

export async function getLyvraAccessToken() {
  if (hubManaged) return (await getHubBrowserSession())?.accessToken ?? null;
  const { data, error } = await getLegacySupabaseBrowserClient().auth.getSession();
  return error ? null : data.session?.access_token ?? null;
}

export async function getLyvraUserId() {
  if (betaRequested) return betaSubject;
  if (hubManaged) return (await getHubBrowserSession())?.subject ?? null;
  const { data, error } = await getLegacySupabaseBrowserClient().auth.getUser();
  return error ? null : data.user?.id ?? null;
}
