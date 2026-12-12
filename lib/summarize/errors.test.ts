import { describe, expect, test } from 'vitest';
import { FAILURES, failureMessage, failureResponse, type FailureCode } from './errors';

const DAILY = (n: string) =>
  `No more summaries can be made today. More in ${n} (midnight Pacific time). You can still read the list.`;
const LLM = "The summary couldn't be generated. Try again.";

/** Spec 6.11, row by row: code, status, and the sentence for a given number of seconds. */
const TABLE: [FailureCode, number, string, number?][] = [
  ['invalid_request', 400, "That request couldn't be read."],
  ['invalid_url', 400, "That doesn't look like a link to a web page. Check it and try again."],
  ['invalid_steer', 400, "That steer can't be used: up to 120 characters, one line, no links."],
  ['blocked_address', 400, "That address can't be summarized."],
  ['forbidden_origin', 403, ''],
  ['region_unavailable', 451, "New summaries aren't available in your region."],
  [
    'steer_limit_reached',
    409,
    'This link already has five steered summaries. Summarize it without a steer, or read the existing ones.',
  ],
  ['rate_limited', 429, 'You can summarize 10 links an hour. Try again in 23 minutes.', 1_334],
  ['daily_cap_reached', 503, DAILY('5 hours'), 4 * 3_600 + 1],
  ['llm_quota_exhausted', 503, DAILY('5 hours'), 4 * 3_600 + 1],
  ['fetch_timeout', 504, 'The site took too long to respond.'],
  ['upstream_not_found', 422, "That page doesn't exist."],
  ['upstream_forbidden', 422, 'The site refused our request.'],
  ['fetch_failed', 502, "We couldn't reach that site."],
  ['page_too_large', 422, 'That page is too large.'],
  ['not_html', 422, "That link isn't a web page."],
  ['unreadable', 422, 'No article text found. The page may need a login or JavaScript.'],
  ['llm_busy', 503, 'The summarizer is busy. Try again in a minute.', 60],
  ['llm_invalid_output', 502, LLM],
  ['llm_failed', 502, LLM],
  ['llm_timeout', 504, LLM],
  ['service_unavailable', 503, 'Summaries are unavailable right now. Try again shortly.', 30],
  ['save_failed', 503, "The summary couldn't be saved. Try again shortly.", 30],
  ['internal_error', 500, 'Something went wrong. Try again.'],
];

describe('Criterion 3: the error map of spec 6.11, one test per row', () => {
  test('the map has exactly the rows of the table', () => {
    expect(Object.keys(FAILURES).sort()).toEqual(TABLE.map(([code]) => code).sort());
  });

  test.each(TABLE)('%s: %i and its sentence', async (code, status, sentence, seconds) => {
    const response = failureResponse({ code, retryAfterSeconds: seconds }, 'req-1');
    expect(response.status).toBe(status);
    expect(response.headers.get('x-request-id')).toBe('req-1');
    const body = await response.json();
    expect(body.error).toMatchObject({ code, message: sentence, requestId: 'req-1' });
    if (status === 429 || status === 503) {
      expect(response.headers.get('retry-after')).toBe(String(seconds));
      expect(body.error.retryAfterSeconds).toBe(seconds);
    } else {
      expect(response.headers.get('retry-after')).toBeNull();
      expect(body.error).not.toHaveProperty('retryAfterSeconds');
    }
  });
});

describe('N in a sentence: rounded up, never below 1, singular for 1', () => {
  test.each([
    [0, 'Try again in 1 minute.'],
    [1, 'Try again in 1 minute.'],
    [60, 'Try again in 1 minute.'],
    [61, 'Try again in 2 minutes.'],
    [3_600, 'Try again in 60 minutes.'],
  ])('rate_limited with %i seconds', (seconds, end) => {
    expect(failureMessage('rate_limited', seconds)).toBe(
      `You can summarize 10 links an hour. ${end}`,
    );
  });

  test.each([
    [0, '1 hour'],
    [3_600, '1 hour'],
    [3_601, '2 hours'],
    [51_600, '15 hours'],
  ])('daily_cap_reached with %i seconds', (seconds, n) => {
    expect(failureMessage('daily_cap_reached', seconds)).toBe(DAILY(n));
  });
});
