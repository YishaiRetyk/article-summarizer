/**
 * The database calls of the follow-up route, as the flow sees them. lib/server/supabase.ts is the
 * real one, over the functions of supabase/migrations/0004_follow_up_limits.sql and
 * read_article_text of 0002; the route's tests use a fake that behaves like that SQL.
 */
import type { StoredText } from '../summarize/store';

export type QuestionPreflightOutcome = 'ok' | 'ip_limited' | 'cap_reached' | 'share_reached';
export type QuestionReservationOutcome = 'ok' | 'share_reached' | 'cap_reached';

/** Every method throws a `StoreError` and nothing else. */
export interface FollowUpStore {
  /** Step 4: `public.preflight_question`. */
  preflightQuestion(
    ipHash: string,
    ipLimit: number,
    cap: number,
    share: number,
    signal: AbortSignal,
  ): Promise<{ outcome: QuestionPreflightOutcome; retryAfterSeconds: number }>;
  /** Step 5: the summary's URL by its id, or null when the row is gone. */
  loadSummaryUrl(id: string, signal: AbortSignal): Promise<string | null>;
  /** Step 5: `public.read_article_text`, the URL's stored text, or null when it is gone. */
  readArticleText(url: string, signal: AbortSignal): Promise<StoredText | null>;
  /** Step 6: `public.reserve_question`, one unit against both the share and the cap, or neither. */
  reserveQuestion(
    cap: number,
    share: number,
    signal: AbortSignal,
  ): Promise<{
    outcome: QuestionReservationOutcome;
    windowStart: string;
    retryAfterSeconds: number;
  }>;
  /** Spec 6.8: `public.exhaust_daily_cap`, with the reservation's day. */
  exhaustDailyCap(windowStart: string, cap: number, signal: AbortSignal): Promise<void>;
}
