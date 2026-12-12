// The Supabase client the page uses (spec 9.6): the publishable key only, and nothing kept in
// the browser. There are no accounts, so session persistence, token refresh and URL detection
// are off.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

export type BrowserClient = SupabaseClient<Database>;

let client: BrowserClient | null = null;

export function browserClient(): BrowserClient {
  // Written out in full so that Next.js puts the two public values into the page's script.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('The Supabase URL and publishable key are not set.');
  client ??= createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return client;
}
