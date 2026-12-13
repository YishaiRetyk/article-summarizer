import { handleKeepAwake } from '../../../lib/keep-awake/handler';
import { readOneRow } from '../../../lib/keep-awake/read';

/**
 * Spec 9.9: the route Vercel's daily cron calls (`vercel.json`), so the free Supabase project sees
 * a read every day. Guarded by `CRON_SECRET`; one read through the Data API. No `runtime` export.
 */
export async function GET(request: Request): Promise<Response> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return handleKeepAwake(request, {
    cronSecret: process.env.CRON_SECRET,
    read: async () => {
      if (!url || !publishableKey)
        throw new Error('The Supabase URL or publishable key is not set.');
      await readOneRow({ url, publishableKey });
    },
  });
}
