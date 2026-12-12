/**
 * The one error map of the summary route (spec 6.11): code, status and the sentence the visitor
 * sees. Rows used by later issues (`region_unavailable`, `invalid_steer`,
 * `steer_limit_reached`) are here too.
 */

export type FailureCode =
  | 'invalid_request'
  | 'invalid_url'
  | 'invalid_steer'
  | 'blocked_address'
  | 'forbidden_origin'
  | 'region_unavailable'
  | 'steer_limit_reached'
  | 'rate_limited'
  | 'daily_cap_reached'
  | 'llm_quota_exhausted'
  | 'fetch_timeout'
  | 'upstream_not_found'
  | 'upstream_forbidden'
  | 'fetch_failed'
  | 'page_too_large'
  | 'not_html'
  | 'unreadable'
  | 'llm_busy'
  | 'llm_invalid_output'
  | 'llm_failed'
  | 'llm_timeout'
  | 'service_unavailable'
  | 'save_failed'
  | 'internal_error';

/** `N` in a sentence is worked out from the seconds the server sends. */
type Sentence = string | ((retryAfterSeconds: number) => string);

/** Rounded up, never below 1, singular for 1. */
function count(seconds: number, unitSeconds: number, unit: string): string {
  const n = Math.max(1, Math.ceil(seconds / unitSeconds));
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

const DAILY_CAP_SENTENCE = (seconds: number) =>
  `No more summaries can be made today. More in ${count(seconds, 3_600, 'hour')} (midnight Pacific time). You can still read the list.`;
const LLM_FAILED_SENTENCE = "The summary couldn't be generated. Try again.";

export const FAILURES: Record<FailureCode, { status: number; sentence: Sentence }> = {
  invalid_request: { status: 400, sentence: "That request couldn't be read." },
  invalid_url: {
    status: 400,
    sentence: "That doesn't look like a link to a web page. Check it and try again.",
  },
  invalid_steer: {
    status: 400,
    sentence: "That steer can't be used: up to 120 characters, one line, no links.",
  },
  blocked_address: { status: 400, sentence: "That address can't be summarized." },
  // "(not shown)": the page never shows it, so the message is empty.
  forbidden_origin: { status: 403, sentence: '' },
  region_unavailable: { status: 451, sentence: "New summaries aren't available in your region." },
  steer_limit_reached: {
    status: 409,
    sentence:
      'This link already has five steered summaries. Summarize it without a steer, or read the existing ones.',
  },
  rate_limited: {
    status: 429,
    sentence: (seconds) =>
      `You can summarize 10 links an hour. Try again in ${count(seconds, 60, 'minute')}.`,
  },
  daily_cap_reached: { status: 503, sentence: DAILY_CAP_SENTENCE },
  llm_quota_exhausted: { status: 503, sentence: DAILY_CAP_SENTENCE },
  fetch_timeout: { status: 504, sentence: 'The site took too long to respond.' },
  upstream_not_found: { status: 422, sentence: "That page doesn't exist." },
  upstream_forbidden: { status: 422, sentence: 'The site refused our request.' },
  fetch_failed: { status: 502, sentence: "We couldn't reach that site." },
  page_too_large: { status: 422, sentence: 'That page is too large.' },
  not_html: { status: 422, sentence: "That link isn't a web page." },
  unreadable: {
    status: 422,
    sentence: 'No article text found. The page may need a login or JavaScript.',
  },
  llm_busy: { status: 503, sentence: 'The summarizer is busy. Try again in a minute.' },
  llm_invalid_output: { status: 502, sentence: LLM_FAILED_SENTENCE },
  llm_failed: { status: 502, sentence: LLM_FAILED_SENTENCE },
  llm_timeout: { status: 504, sentence: LLM_FAILED_SENTENCE },
  service_unavailable: {
    status: 503,
    sentence: 'Summaries are unavailable right now. Try again shortly.',
  },
  save_failed: { status: 503, sentence: "The summary couldn't be saved. Try again shortly." },
  internal_error: { status: 500, sentence: 'Something went wrong. Try again.' },
};

/** A failure as the route answers it. `retryAfterSeconds` is set for every 429 and 503. */
export type Failure = { code: FailureCode; retryAfterSeconds?: number };

export type FailureBody = {
  error: { code: FailureCode; message: string; requestId: string; retryAfterSeconds?: number };
};

export function failureStatus(code: FailureCode): number {
  return FAILURES[code].status;
}

export function failureMessage(code: FailureCode, retryAfterSeconds = 0): string {
  const { sentence } = FAILURES[code];
  return typeof sentence === 'string' ? sentence : sentence(retryAfterSeconds);
}

/** The JSON body and headers of a failure response (spec 6.1). */
export function failureResponse(failure: Failure, requestId: string): Response {
  const status = failureStatus(failure.code);
  const body: FailureBody = {
    error: {
      code: failure.code,
      message: failureMessage(failure.code, failure.retryAfterSeconds),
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
