/**
 * The shapes of `POST /api/summarize` (spec 6.1), shared by the route and the page. Types only,
 * and nothing that reads the server's environment, so the page may import it.
 */
import type { FailureCode } from './errors';

/** A row of `public.summaries` exactly as the list read returns it: nine columns, no `steer_key`. */
export type SummaryRow = {
  id: string;
  url: string;
  steer: string;
  title: string;
  language: string;
  takeaway: string;
  key_points: string[];
  truncated: boolean;
  created_at: string;
};

/** The list read's columns (lib/summaries/summary.ts reads the same nine). */
export const SUMMARY_COLUMNS =
  'id, url, steer, title, language, takeaway, key_points, truncated, created_at';

/**
 * The request body. `distinctId` and `sessionId` are the browser's PostHog ids (spec 10.3);
 * `isProof` marks a proof run (spec 18 item 9). All three are untrusted labels for the events.
 */
export type SummarizeRequest = {
  url: string;
  steer?: string;
  distinctId?: string;
  sessionId?: string;
  isProof?: true;
};

/**
 * 201 when this request saved a new row, 200 otherwise. `cached` is true only for a hit.
 * `steerIgnored` is true, and present, only when a steer was sent and not applied (spec 6.7,
 * 18 item 7): the summary is then the ordinary, unsteered one.
 */
export type SummarizeSuccess = {
  summary: SummaryRow;
  cached: boolean;
  requestId: string;
  steerIgnored?: true;
};

/** Every failure. `retryAfterSeconds` comes with every 429 and 503. */
export type FailureBody = {
  error: { code: FailureCode; message: string; requestId: string; retryAfterSeconds?: number };
};
