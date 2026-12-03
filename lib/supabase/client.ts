import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

let browserClient: SupabaseClient<Database> | undefined;
export function getSupabaseBrowserClient() {
  if (!browserClient) {
    // Supabase's query builders still construct the REST and Edge requests. Our
    // same-origin gateway verifies the Hub grant and attaches the local user's JWT.
    const origin = typeof window === 'undefined' ? 'https://localhost' : window.location.origin;
    browserClient = createClient<Database>(origin + '/api/hub/data', 'hub-browser', {
      accessToken: async () => 'hub-browser',
      global: { fetch: async (url, init = {}) => {
        const headers = new Headers(init.headers);
        headers.set('X-Lyvra-Request', 'hub');
        const response = await fetch(url, {...init, headers, credentials:'same-origin', cache:'no-store'});
        if (response.headers.get('X-Hub-Access') === 'ended') window.dispatchEvent(new Event('lyvra:access-ended'));
        return response;
      }}
    });
  }
  return browserClient;
}
