import { count } from '../summarize/errors';
import type { FollowUpFailureBody } from './api';

/**
 * The one error map of the follow-up route (spec 7.3): code, status and the sentence the visitor
 * sees, shown in place of the answer.
 */

export type FollowUpFailureCode =
  | 'invalid_request'
  | 'invalid_question'
  | 'forbidden_origin'
  | 'region_unavailable'
  | 'rate_limited'
  | 'summary_not_found'
  | 'text_unavailable'
  | 'followup_cap_reached'
  | 'daily_cap_reached'
  | 'llm_quota_exhausted'
  | 'llm_busy'
  | 'llm_invalid_output'
  | 'llm_failed'
  | 'llm_timeout'
  | 'service_unavailable'
  | 'internal_error';

/** `N` in a sentence is worked out from the seconds the server sends. */
type Sentence = string | ((retryAfterSeconds: number) => string);

const CAP_SENTENCE = (seconds: number) =>
  `No more questions can be answered today. More in ${count(seconds, 3_600, 'hour')} (midnight Pacific time).`;
const LLM_SENTENCE = "That question couldn't be answered. Try again.";

export const FOLLOW_UP_FAILURES: Record<
  FollowUpFailureCode,
  { status: number; sentence: Sentence }
> = {
  invalid_request: { status: 400, sentence: "That question couldn't be sent." },
  invalid_question: { status: 400, sentence: 'Ask one question of up to 300 characters.' },
  // "(not shown)": the page never shows it, so the message is empty.
  forbidden_origin: { status: 403, sentence: '' },
  region_unavailable: {
    status: 451,
    sentence: "Follow-up questions aren't available in your region.",
  },
  rate_limited: {
    status: 429,
    sentence: (seconds) =>
      `You can ask 20 questions an hour. Try again in ${count(seconds, 60, 'minute')}.`,
  },
  summary_not_found: { status: 404, sentence: 'This summary is no longer available.' },
  text_unavailable: { status: 422, sentence: "Follow-ups aren't available for this summary." },
  followup_cap_reached: { status: 503, sentence: CAP_SENTENCE },
  daily_cap_reached: { status: 503, sentence: CAP_SENTENCE },
  llm_quota_exhausted: { status: 503, sentence: CAP_SENTENCE },
  llm_busy: { status: 503, sentence: 'Answers are busy. Try again in a minute.' },
  llm_invalid_output: { status: 502, sentence: LLM_SENTENCE },
  llm_failed: { status: 502, sentence: LLM_SENTENCE },
  llm_timeout: { status: 504, sentence: LLM_SENTENCE },
  service_unavailable: {
    status: 503,
    sentence: 'Questions are unavailable right now. Try again shortly.',
  },
  internal_error: { status: 500, sentence: 'Something went wrong. Try again.' },
};

/** A failure as the route answers it. `retryAfterSeconds` is set for every 429 and 503. */
export type FollowUpFailure = { code: FollowUpFailureCode; retryAfterSeconds?: number };

export function followUpFailureMessage(code: FollowUpFailureCode, retryAfterSeconds = 0): string {
  const { sentence } = FOLLOW_UP_FAILURES[code];
  return typeof sentence === 'string' ? sentence : sentence(retryAfterSeconds);
}

/** The JSON body and headers of a failure response, as the summary route's (spec 6.1). */
export function followUpFailureResponse(failure: FollowUpFailure, requestId: string): Response {
  const { status } = FOLLOW_UP_FAILURES[failure.code];
  const body: FollowUpFailureBody = {
    error: {
      code: failure.code,
      message: followUpFailureMessage(failure.code, failure.retryAfterSeconds),
      requestId,
    },
  };
  const headers = new Headers({ 'X-Request-Id': requestId, 'Cache-Control': 'no-store' });
  if ((status === 429 || status === 503) && failure.retryAfterSeconds !== undefined) {
    const seconds = Math.max(1, Math.ceil(failure.retryAfterSeconds));
    body.error.retryAfterSeconds = seconds;
    headers.set('Retry-After', String(seconds));
  }
  return Response.json(body, { status, headers });
}
