async function accessFlag(name: "lyvra_hub_only" | "lyvra_hub_session_permitted", token?: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !key) return null;
  try {
    const headers = new Headers({ apikey: key });
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(new URL("/rest/v1/rpc/" + name, url), {
      headers, redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const value = await response.json();
    return typeof value === "boolean" ? value : null;
  } catch {
    return null;
  }
}

export function hubOnlyAccess() {
  return accessFlag("lyvra_hub_only");
}

export async function mayUseLyvraSession(token: string) {
  return (await accessFlag("lyvra_hub_session_permitted", token)) === true;
}
