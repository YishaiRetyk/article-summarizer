import 'server-only';

import { createClient } from '@supabase/supabase-js';

/**
 * The keep-awake route's one read through the Data API (spec 9.9): one row of `summaries`, with
 * the publishable key, the same access the page has, and never retried. It needs no secret key, because reading
 * the public list is all it does. It throws when the Data API answers with an error.
 */
export async function readOneRow(options: {
  url: string;
  publishableKey: string;
  /** For tests: the fetch the client sends through. */
  fetch?: typeof fetch;
}): Promise<void> {
  const db = createClient(options.url, options.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(options.fetch ? { global: { fetch: options.fetch } } : {}),
  });
  // supabase-js retries a GET on a 503 or 520 by itself, up to three times; this read is one.
  const { error } = await db.from('summaries').select('id').limit(1).retry(false);
  if (error) throw new Error('The Data API answered with an error.');
}
