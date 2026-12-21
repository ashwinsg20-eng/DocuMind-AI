import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
// Supabase calls it the publishable key now; the older anon key works the same way.
const anonKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

/** null until .env holds the project settings. The client keeps and refreshes the session. */
export const supabase = url && anonKey ? createClient(url, anonKey, { auth: { flowType: 'pkce' } }) : null;

/** Headers that identify the signed-in user to the local server. */
export async function authHeaders(): Promise<Record<string, string>> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** The server no longer accepts the session: end it here too, which shows the sign-in screen. */
export const sessionEnded = () => void supabase?.auth.signOut({ scope: 'local' });
