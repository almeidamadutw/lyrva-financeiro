import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { projectUrl, publishableKey } from "@/lib/supabase/config";

type HubBrowserSession = { accessToken: string; subject: string; validUntil: number };

let browserClient: SupabaseClient<Database> | undefined;
let hubClient: SupabaseClient<Database> | undefined;
let hubManaged = false;
let cachedHubSession: HubBrowserSession | null = null;
let pendingHubSession: Promise<HubBrowserSession | null> | null = null;

export function getLegacySupabaseBrowserClient() {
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
  if (hubManaged) return (await getHubBrowserSession())?.subject ?? null;
  const { data, error } = await getLegacySupabaseBrowserClient().auth.getUser();
  return error ? null : data.user?.id ?? null;
}
