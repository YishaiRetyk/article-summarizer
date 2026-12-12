import { describe, expect, test } from 'vitest';
import {
  FOLLOW_UP_FAILURES,
  followUpFailureMessage,
  followUpFailureResponse,
  type FollowUpFailureCode,
} from './errors';

const CAP = (n: string) =>
  `No more questions can be answered today. More in ${n} (midnight Pacific time).`;
const LLM = "That question couldn't be answered. Try again.";

/** Spec 7.3, row by row: code, status, and the sentence for a given number of seconds. */
const TABLE: [FollowUpFailureCode, number, string, number?][] = [
  ['invalid_request', 400, "That question couldn't be sent."],
  ['invalid_question', 400, 'Ask one question of up to 300 characters.'],
  ['forbidden_origin', 403, ''],
  ['region_unavailable', 451, "Follow-up questions aren't available in your region."],
  ['rate_limited', 429, 'You can ask 20 questions an hour. Try again in 41 minutes.', 2_460],
  ['summary_not_found', 404, 'This summary is no longer available.'],
  ['text_unavailable', 422, "Follow-ups aren't available for this summary."],
  ['followup_cap_reached', 503, CAP('7 hours'), 23_400],
  ['daily_cap_reached', 503, CAP('7 hours'), 23_400],
  ['llm_quota_exhausted', 503, CAP('1 hour'), 1_200],
  ['llm_busy', 503, 'Answers are busy. Try again in a minute.', 60],
  ['llm_invalid_output', 502, LLM],
  ['llm_failed', 502, LLM],
  ['llm_timeout', 504, LLM],
  ['service_unavailable', 503, 'Questions are unavailable right now. Try again shortly.', 30],
  ['internal_error', 500, 'Something went wrong. Try again.'],
];

describe('Criterion 1: the error map of spec 7.3, one test per row', () => {
  test('the map has exactly the rows of the table', () => {
    expect(Object.keys(FOLLOW_UP_FAILURES).sort()).toEqual(TABLE.map(([code]) => code).sort());
  });

  test.each(TABLE)('%s: %i and its sentence', async (code, status, sentence, seconds) => {
    const response = followUpFailureResponse({ code, retryAfterSeconds: seconds }, 'req-1');
    expect(response.status).toBe(status);
    expect(response.headers.get('x-request-id')).toBe('req-1');
    expect(response.headers.get('cache-control')).toBe('no-store');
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
    [20, 'Try again in 1 minute.'],
    [61, 'Try again in 2 minutes.'],
  ])('rate_limited with %i seconds', (seconds, end) => {
    expect(followUpFailureMessage('rate_limited', seconds)).toBe(
      `You can ask 20 questions an hour. ${end}`,
    );
  });

  test.each([
    [1_200, '1 hour'],
    [3_601, '2 hours'],
  ])('followup_cap_reached with %i seconds', (seconds, n) => {
    expect(followUpFailureMessage('followup_cap_reached', seconds)).toBe(CAP(n));
  });
});
