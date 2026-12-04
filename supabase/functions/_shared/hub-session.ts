// The function's own getUser and role checks still apply. The native session
// must also have been registered by the Hub exchange on the finance server.
export async function isHubNativeSession(token: string) {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_ANON_KEY') || JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}').default;
  if (!url || !key) return false;
  try {
    const result = await fetch(url + '/rest/v1/rpc/require_hub_native_session', {
      method:'POST', headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:'{}', redirect:'error', signal:AbortSignal.timeout(5000)
    });
    return result.ok;
  } catch { return false; }
}
