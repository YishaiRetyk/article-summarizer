import 'server-only';

import { createClient, type PostgrestError } from '@supabase/supabase-js';
import type {
  FollowUpStore,
  QuestionPreflightOutcome,
  QuestionReservationOutcome,
} from '../follow-up/store';
import {
  StoreError,
  SUMMARY_COLUMNS,
  type PreflightOutcome,
  type SummaryRow,
  type SummaryStore,
} from '../summarize/store';

/**
 * The server's Supabase client, with the secret key, behind every write (spec 4). Session
 * persistence, token refresh and URL detection are off: there are no accounts. One store serves
 * both routes.
 */
export function createSupabaseStore(options: {
  url: string;
  secretKey: string;
  /** For tests: the fetch the client sends through. */
  fetch?: typeof fetch;
}): SummaryStore & FollowUpStore {
  const db = createClient(options.url, options.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(options.fetch ? { global: { fetch: options.fetch } } : {}),
  });

  /** One row from a function that returns a table, or a `StoreError`. */
  async function one<T>(
    call: PromiseLike<{ data: unknown; error: PostgrestError | null }>,
  ): Promise<T> {
    const { data, error } = await call;
    if (error) throw new StoreError(isRefusal(error) ? 'rejected' : 'unavailable');
    const row = Array.isArray(data) ? data[0] : data;
    if (row === undefined || row === null) throw new StoreError('unavailable');
    return row as T;
  }

  return {
    async lookup(url, steerKey, signal) {
      const { data, error } = await db
        .from('summaries')
        .select(SUMMARY_COLUMNS)
        .eq('url', url)
        .eq('steer_key', steerKey)
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw new StoreError('unavailable');
      return (data as SummaryRow | null) ?? null;
    },

    async countSteeredRows(url, signal) {
      const { data, error } = await db
        .rpc('count_steered_rows', { p_url: url })
        .abortSignal(signal);
      if (error || !Number.isSafeInteger(data)) throw new StoreError('unavailable');
      return data as number;
    },

    async preflight(ipHash, ipLimit, cap, signal) {
      const row = await one<{ outcome: PreflightOutcome; retry_after_seconds: number }>(
        db
          .rpc('preflight', { p_ip_hash: ipHash, p_ip_limit: ipLimit, p_cap: cap })
          .abortSignal(signal),
      );
      if (!['ok', 'ip_limited', 'cap_reached'].includes(row.outcome)) {
        throw new StoreError('unavailable');
      }
      return { outcome: row.outcome, retryAfterSeconds: row.retry_after_seconds };
    },

    async readArticleText(url, signal) {
      const { data, error } = await db.rpc('read_article_text', { p_url: url }).abortSignal(signal);
      if (error) throw new StoreError('unavailable');
      const row = Array.isArray(data) ? data[0] : null;
      return row ? { title: row.title, text: row.text, truncated: row.truncated } : null;
    },

    async reserveAttempt(cap, signal) {
      const row = await one<{
        allowed: boolean;
        window_start: string;
        retry_after_seconds: number;
      }>(db.rpc('reserve_attempt', { p_cap: cap }).abortSignal(signal));
      return {
        allowed: row.allowed === true,
        windowStart: row.window_start,
        retryAfterSeconds: row.retry_after_seconds,
      };
    },

    async exhaustDailyCap(windowStart, cap, signal) {
      const { error } = await db
        .rpc('exhaust_daily_cap', { p_window_start: windowStart, p_cap: cap })
        .abortSignal(signal);
      if (error) throw new StoreError('unavailable');
    },

    async preflightQuestion(ipHash, ipLimit, cap, share, signal) {
      const row = await one<{ outcome: QuestionPreflightOutcome; retry_after_seconds: number }>(
        db
          .rpc('preflight_question', {
            p_ip_hash: ipHash,
            p_ip_limit: ipLimit,
            p_cap: cap,
            p_share: share,
          })
          .abortSignal(signal),
      );
      if (!['ok', 'ip_limited', 'cap_reached', 'share_reached'].includes(row.outcome)) {
        throw new StoreError('unavailable');
      }
      return { outcome: row.outcome, retryAfterSeconds: row.retry_after_seconds };
    },

    async loadSummaryUrl(id, signal) {
      const { data, error } = await db
        .from('summaries')
        .select('url')
        .eq('id', id)
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw new StoreError('unavailable');
      const url = (data as { url?: unknown } | null)?.url;
      return typeof url === 'string' ? url : null;
    },

    async reserveQuestion(cap, share, signal) {
      const row = await one<{
        outcome: QuestionReservationOutcome;
        window_start: string;
        retry_after_seconds: number;
      }>(db.rpc('reserve_question', { p_cap: cap, p_share: share }).abortSignal(signal));
      if (!['ok', 'share_reached', 'cap_reached'].includes(row.outcome)) {
        throw new StoreError('unavailable');
      }
      return {
        outcome: row.outcome,
        windowStart: row.window_start,
        retryAfterSeconds: row.retry_after_seconds,
      };
    },

    async pruneArticleTexts(keep, signal) {
      const { error } = await db.rpc('prune_article_texts', { p_keep: keep }).abortSignal(signal);
      if (error) throw new StoreError('unavailable');
    },

    async saveSummary(input, signal) {
      const { data, error } = await db
        .rpc('save_summary', {
          p_url: input.url,
          p_steer: input.steer,
          p_steer_key: input.steerKey,
          p_title: input.title,
          p_language: input.language,
          p_takeaway: input.takeaway,
          p_key_points: [...input.keyPoints],
          p_truncated: input.truncated,
          p_text: input.text,
        })
        .abortSignal(signal);
      if (error) throw new StoreError(isRefusal(error) ? 'rejected' : 'unavailable');
      if (!Array.isArray(data)) throw new StoreError('unavailable');
      const row = data[0] as (SummaryRow & { steer_key: string; created: boolean }) | undefined;
      if (row === undefined) {
        // Migration 0003: no row at all means a steered save found five steered rows and
        // inserted nothing. Any other save always returns one row.
        if (input.steerKey !== '') return { steerLimitReached: true };
        throw new StoreError('unavailable');
      }
      // The row as the list read returns it: `steer_key` is not one of its columns.
      const summary: SummaryRow = {
        id: row.id,
        url: row.url,
        steer: row.steer,
        title: row.title,
        language: row.language,
        takeaway: row.takeaway,
        key_points: row.key_points,
        truncated: row.truncated,
        created_at: row.created_at,
      };
      return { row: summary, created: row.created === true };
    },
  };
}

/**
 * The database refused the data itself: a check, a not-null, a unique or a foreign key
 * (SQLSTATE class 23), or a bad value (class 22). Anything else is the database being
 * unavailable.
 */
function isRefusal(error: PostgrestError): boolean {
  return /^2[23][0-9A-Z]{3}$/.test(error.code ?? '');
}
