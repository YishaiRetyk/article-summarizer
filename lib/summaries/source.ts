// Where the list's rows come from (spec 9.6). The list talks to this seam, so a test can hand it a
// fake; `supabaseSource` is the real one, over the browser client and the publishable key.
import type { BrowserClient } from '../supabase/browser';
import { SUMMARY_COLUMNS, type Summary } from './summary';

/** The rows of one page of the list. */
export const PAGE_SIZE = 100;

/** The last row the list holds: the next page starts below it. */
export type Cursor = Pick<Summary, 'created_at' | 'id'>;

export type ListenStatus = 'SUBSCRIBED' | 'TIMED_OUT' | 'CLOSED' | 'CHANNEL_ERROR';

export interface SummarySource {
  /** One page, newest first: the first page without a cursor, else the rows below it. Raw rows. */
  readPage(before?: Cursor): Promise<unknown[]>;
  /** Listens for INSERT on summaries. Returns the function that stops listening. */
  listen(onInsert: (raw: unknown) => void, onStatus: (status: ListenStatus) => void): () => void;
}

/** Double quotes keep the time's `+` and `:` and the id literal inside PostgREST's `or` filter. */
export const olderThan = (c: Cursor): string =>
  `created_at.lt."${c.created_at}",and(created_at.eq."${c.created_at}",id.lt."${c.id}")`;

export function supabaseSource(client: BrowserClient): SummarySource {
  // Each subscription gets a topic of its own, so one made by "Try again" never meets the
  // channel it replaces while that one is still being removed.
  let joins = 0;
  return {
    async readPage(before) {
      let query = client
        .from('summaries')
        .select(SUMMARY_COLUMNS)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(PAGE_SIZE);
      if (before) query = query.or(olderThan(before));
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      return data ?? [];
    },
    listen(onInsert, onStatus) {
      // wait: SUBSCRIBED comes only once the server is streaming changes, so the read that
      // follows it cannot miss an insert made in between.
      const channel = client
        .channel(`summaries-${++joins}`, { config: { postgres_changes_options: { wait: true } } })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'summaries' }, (p) =>
          onInsert(p.new),
        )
        .subscribe((status) => onStatus(status as ListenStatus));
      return () => {
        void client.removeChannel(channel);
      };
    },
  };
}
