/**
 * The database calls of the summary route, as the flow sees them. lib/server/supabase.ts is the
 * real one, over the functions of supabase/migrations/0002_limits_and_save.sql and
 * 0003_steer_limit.sql; the route's tests use a fake that behaves like that SQL.
 */

export { SUMMARY_COLUMNS, type SummaryRow } from './api';
import type { SummaryRow } from './api';

export type PreflightOutcome = 'ok' | 'ip_limited' | 'cap_reached';

export type StoredText = { title: string; text: string; truncated: boolean };

export type SaveInput = {
  url: string;
  steer: string;
  steerKey: string;
  title: string;
  language: string;
  takeaway: string;
  keyPoints: readonly string[];
  truncated: boolean;
  /** The article text, saved to `private.article_texts` with the title and flag above. */
  text: string;
};

/**
 * `unavailable`: the database could not be reached or did not answer in time.
 * `rejected`: the database refused the row, which is a bug (spec 6.11), never retried.
 */
export class StoreError extends Error {
  constructor(readonly kind: 'unavailable' | 'rejected') {
    super(kind);
    this.name = 'StoreError';
  }
}

/**
 * What `save_summary` answers: the row, new or existing, or, for a steered row, the refusal of
 * migration 0003 when the URL already has five steered rows (the function returns no row).
 */
export type SaveResult = { row: SummaryRow; created: boolean } | { steerLimitReached: true };

/** Every method throws a `StoreError` and nothing else. */
export interface SummaryStore {
  /** Step 3: the row for a URL and steer key, or null. */
  lookup(url: string, steerKey: string, signal: AbortSignal): Promise<SummaryRow | null>;
  /** Step 5: `public.count_steered_rows`, the URL's steered rows. */
  countSteeredRows(url: string, signal: AbortSignal): Promise<number>;
  /** Step 6: `public.preflight`. */
  preflight(
    ipHash: string,
    ipLimit: number,
    cap: number,
    signal: AbortSignal,
  ): Promise<{ outcome: PreflightOutcome; retryAfterSeconds: number }>;
  /** Step 7: `public.read_article_text`. */
  readArticleText(url: string, signal: AbortSignal): Promise<StoredText | null>;
  /** Step 10: `public.reserve_attempt`. */
  reserveAttempt(
    cap: number,
    signal: AbortSignal,
  ): Promise<{ allowed: boolean; windowStart: string; retryAfterSeconds: number }>;
  /** Spec 6.8: `public.exhaust_daily_cap`, with the reservation's day. */
  exhaustDailyCap(windowStart: string, cap: number, signal: AbortSignal): Promise<void>;
  /** After a save that created a row: `public.prune_article_texts`, keeping the newest `keep`. */
  pruneArticleTexts(keep: number, signal: AbortSignal): Promise<void>;
  /** Step 13: `public.save_summary`. */
  saveSummary(input: SaveInput, signal: AbortSignal): Promise<SaveResult>;
}
