import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { propertyNames } from '../analytics/events';
import { ProviderError } from '../llm/provider';
import { createHarness, VALID_OUTPUT } from '../summarize/testing/harness';
import { ANSWERED, ARTICLE_URL, createFollowUpHarness, NOT_ANSWERED } from './testing/harness';

/**
 * Issue #8, criteria 1, 3, 4 and 5 on the follow-up route: the regional refusal, one terminal
 * event per response and one attempt event per LLM attempt with exactly the properties of spec
 * 10.2, the sentinels (the question, the answer, the summary id) and identity.
 */

const Q = 'Who approved the sea wall?';
const BROWSER = '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d';
const SESSION = '019b1f2e-4444-7a5b-8c6d-7e8f9a0b1c2d';
const MISSING_ID = '00000000-0000-4000-8000-000000009999';

type Harness = ReturnType<typeof createFollowUpHarness>;
type Result = Awaited<ReturnType<Harness['ask']>>;

function eventsOf(h: Harness, result: Result) {
  const id = result.response.headers.get('x-request-id');
  const mine = h.events.filter((e) => e.properties.request_id === id);
  return {
    terminal: mine.filter((e) => e.event.startsWith('followup_request_')),
    attempts: mine.filter((e) => e.event.startsWith('gemini_followup_')),
    all: mine,
  };
}

function expectKeys(event: { event: string; properties: object }, extra: string[] = []) {
  const { always } = propertyNames(event.event as never);
  expect(Object.keys(event.properties).sort()).toEqual([...always, ...extra].sort());
}

const fail = (kind: ConstructorParameters<typeof ProviderError>[0], status?: number) => ({
  fail: new ProviderError(kind, status),
});

type Row = {
  code: string;
  status: number;
  options?: Parameters<typeof createFollowUpHarness>[0];
  /** Runs before the question; may return the summary id to ask about. */
  prepare?: (h: Harness, id: string) => Promise<string | void> | string | void;
  body?: (id: string) => unknown;
  init?: Parameters<Harness['ask']>[1];
  attempts: string[];
  /** Whether the stored text was loaded, so `truncated` is known. */
  loaded: boolean;
  more?: Record<string, unknown>;
};

const ROWS: Row[] = [
  {
    code: 'invalid_request',
    status: 400,
    body: () => ({ summaryId: 'not-a-uuid', question: Q }),
    attempts: [],
    loaded: false,
  },
  {
    code: 'invalid_question',
    status: 400,
    body: (id) => ({ summaryId: id, question: 'one\ntwo' }),
    attempts: [],
    loaded: false,
  },
  {
    code: 'forbidden_origin',
    status: 403,
    init: { headers: { origin: 'https://elsewhere.example' } },
    attempts: [],
    loaded: false,
  },
  {
    code: 'region_unavailable',
    status: 451,
    init: { headers: { 'x-vercel-ip-country': 'FR' } },
    attempts: [],
    loaded: false,
  },
  {
    code: 'rate_limited',
    status: 429,
    prepare: async (h, id) => {
      for (let i = 0; i < 20; i += 1) await h.ask({ summaryId: id, question: Q });
    },
    attempts: [],
    loaded: false,
  },
  {
    code: 'summary_not_found',
    status: 404,
    body: () => ({ summaryId: MISSING_ID, question: Q }),
    attempts: [],
    loaded: false,
  },
  {
    code: 'text_unavailable',
    status: 422,
    prepare: (h) => {
      h.db.texts.clear();
    },
    attempts: [],
    loaded: false,
  },
  {
    code: 'followup_cap_reached',
    status: 503,
    options: { share: 1 },
    prepare: async (h, id) => {
      await h.ask({ summaryId: id, question: Q });
    },
    attempts: [],
    loaded: false,
  },
  {
    code: 'daily_cap_reached',
    status: 503,
    options: { cap: 1 },
    prepare: async (h, id) => {
      await h.ask({ summaryId: id, question: Q });
    },
    attempts: [],
    loaded: false,
  },
  {
    code: 'llm_quota_exhausted',
    status: 503,
    options: { steps: [fail('daily_quota', 429)] },
    attempts: ['daily_quota'],
    loaded: true,
  },
  {
    code: 'llm_busy',
    status: 503,
    options: { steps: [fail('rate_limited', 429)] },
    attempts: ['rate_limited'],
    loaded: true,
  },
  {
    code: 'llm_invalid_output',
    status: 502,
    options: { steps: [{ output: { ...ANSWERED, answer: '' } }] },
    attempts: ['invalid_output', 'invalid_output'],
    loaded: true,
  },
  {
    code: 'llm_failed',
    status: 502,
    options: { steps: [fail('misconfigured', 401)] },
    attempts: ['misconfigured'],
    loaded: true,
  },
  {
    code: 'llm_timeout',
    status: 504,
    options: { steps: [fail('timeout')] },
    attempts: ['timeout'],
    loaded: true,
  },
  {
    code: 'service_unavailable',
    status: 503,
    prepare: (h) => {
      h.db.failures.preflightQuestion = ['unavailable'];
    },
    attempts: [],
    loaded: false,
  },
  {
    code: 'internal_error',
    status: 500,
    // A stored text of the wrong shape breaks the prompt's building, outside every catch.
    prepare: (h) => {
      h.db.store.readArticleText = async () =>
        ({ title: 'Sea wall approved', truncated: false }) as never;
    },
    attempts: [],
    loaded: true,
  },
];

describe('Criterion 3: one test per row of the failure table of spec 7.3, with its events', () => {
  test('every row of the table is here', async () => {
    const { FOLLOW_UP_FAILURES } = await import('./errors');
    expect(ROWS.map((r) => r.code).sort()).toEqual(Object.keys(FOLLOW_UP_FAILURES).sort());
  });

  test.each(ROWS)('$status $code', async (row) => {
    const h = createFollowUpHarness(row.options);
    const seeded = await h.seed();
    const id = (await row.prepare?.(h, seeded)) || seeded;
    const result = await h.ask(row.body?.(id) ?? { summaryId: id, question: Q }, row.init);
    expect(result.status).toBe(row.status);
    expect(result.json.error.code).toBe(row.code);

    const { terminal, attempts } = eventsOf(h, result);
    expect(terminal).toHaveLength(1);
    const [event] = terminal;
    expect(event.event).toBe('followup_request_failure');
    expectKeys(event);
    expect(event.distinctId).toBe(`server:${result.json.error.requestId}`);
    expect(event.properties).toMatchObject({
      environment: 'preview',
      is_proof: false,
      request_id: result.json.error.requestId,
      has_browser_id: false,
      outcome_code: row.code,
      http_status: row.status,
      attempts: row.attempts.length,
      truncated: row.loaded ? false : null,
      provider: 'fake',
      model: 'fake-model',
      ...row.more,
    });
    expect(event.properties).not.toHaveProperty('url_host');
    expect(Number.isSafeInteger(event.properties.duration_ms)).toBe(true);

    expect(attempts.map((a) => a.properties.error_kind ?? 'success')).toEqual(row.attempts);
    for (const [i, attempt] of attempts.entries()) {
      expect(attempt.event).toBe('gemini_followup_failure');
      expectKeys(attempt);
      expect(attempt.properties).toMatchObject({
        attempt: i + 1,
        success: false,
        truncated: false,
      });
      expect(attempt.properties).not.toHaveProperty('has_steer');
    }
  });
});

describe('Criterion 3: the successes, and the attempts above the seam', () => {
  test.each([
    ['answered', ANSWERED],
    ['not_answered', NOT_ANSWERED],
  ])('%s: one success event, and one attempt event with the tokens', async (outcome, output) => {
    const h = createFollowUpHarness({
      steps: [{ output, usage: { inputTokens: 900, outputTokens: 40 } }],
    });
    const id = await h.seed();
    const result = await h.ask({ summaryId: id, question: Q });
    expect(result.status).toBe(200);
    const { terminal, attempts } = eventsOf(h, result);
    expect(terminal).toHaveLength(1);
    expect(terminal[0].event).toBe('followup_request_success');
    expectKeys(terminal[0]);
    expect(terminal[0].properties).toMatchObject({
      outcome_code: outcome,
      http_status: 200,
      attempts: 1,
      truncated: false,
    });
    for (const step of ['duration_ms', 'limits_ms', 'lookup_ms', 'llm_ms']) {
      expect(Number.isSafeInteger(terminal[0].properties[step]), step).toBe(true);
    }
    expect(attempts).toHaveLength(1);
    expect(attempts[0].event).toBe('gemini_followup_success');
    expectKeys(attempts[0]);
    expect(attempts[0].properties).toMatchObject({
      attempt: 1,
      success: true,
      input_tokens: 900,
      output_tokens: 40,
    });
  });

  test('a 503, then an answer: a failure and a success attempt event, in order', async () => {
    const h = createFollowUpHarness({ steps: [fail('unavailable', 503), { output: ANSWERED }] });
    const id = await h.seed();
    const result = await h.ask({ summaryId: id, question: Q });
    expect(eventsOf(h, result).attempts.map((a) => [a.event, a.properties.attempt])).toEqual([
      ['gemini_followup_failure', 1],
      ['gemini_followup_success', 2],
    ]);
  });
});

describe('Criterion 1: the regional refusal on the follow-up route', () => {
  test('a refused code gets 451 with no counter charged and no provider call', async () => {
    for (const country of ['DE', 'gb', 'CH', 'IS', 'GP']) {
      const h = createFollowUpHarness();
      const id = await h.seed();
      const result = await h.ask(
        { summaryId: id, question: Q },
        { headers: { 'x-vercel-ip-country': country } },
      );
      expect(result.status, country).toBe(451);
      expect(result.json.error.code).toBe('region_unavailable');
      expect(h.db.calls).toEqual([]);
      expect(h.db.counter('day')).toBe(0);
      expect(h.db.counter('day:ask')).toBe(0);
      expect(h.provider.requests).toEqual([]);
    }
  });

  test('a request with no country header is served', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    expect((await h.ask({ summaryId: id, question: Q })).status).toBe(200);
  });
});

describe('Criterion 5: identity on the follow-up route (spec 10.3)', () => {
  test("the browser's ids and the proof label are used", async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    const result = await h.ask({
      summaryId: id,
      question: Q,
      distinctId: BROWSER,
      sessionId: SESSION,
      isProof: true,
    });
    const all = eventsOf(h, result).all;
    expect(all).toHaveLength(2);
    for (const event of all) {
      expect(event.distinctId).toBe(BROWSER);
      expect(event.properties).toMatchObject({
        has_browser_id: true,
        $session_id: SESSION,
        is_proof: true,
      });
    }
  });

  test('a malformed browser id: the question proceeds, as server:<request_id>', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    const result = await h.ask({ summaryId: id, question: Q, distinctId: '../etc' });
    expect(result.status).toBe(200);
    for (const event of eventsOf(h, result).all) {
      expect(event.distinctId).toBe(`server:${result.json.requestId}`);
      expect(event.properties.has_browser_id).toBe(false);
    }
  });
});

describe('Criterion 4: no event holds a question, an answer, a summary or its id (sentinels)', () => {
  const QUESTION = 'Did SentinelQuestionWord approve it?';
  const ANSWER = 'SentinelAnswerWord approved it.';
  const PATH = 'sentinelpathsegment';
  const QUERY = 'sentinelqueryvalue';
  const SUMMARY = 'SentinelSummaryWord';
  const STEER = 'SentinelSteerWord';

  test.each([
    ['answered', [{ output: { ...ANSWERED, answer: ANSWER } }]],
    ['not answered', [{ output: { ...NOT_ANSWERED, answer: ANSWER } }]],
    ['invalid twice', [{ output: { ...ANSWERED, answer: ANSWER, extra: ANSWER } }]],
    ['a provider failure', [fail('unavailable', 500)]],
  ])('%s, on both routes over one database', async (_name, steps) => {
    // A summary of a planted URL with a planted steer and summary, then questions about it.
    const s = createHarness({
      steps: [
        {
          output: {
            ...VALID_OUTPUT,
            steer_applied: true,
            takeaway: `${SUMMARY} is the point.`,
            key_points: [`${SUMMARY} one.`, `${SUMMARY} two.`, `${SUMMARY} three.`],
          },
        },
      ],
    });
    const url = `https://news.example.com/${PATH}/story?q=${QUERY}`;
    const made = await s.submit({ url, steer: STEER });
    expect(made.status).toBe(201);
    const id = made.json.summary.id;
    const h = createFollowUpHarness({ db: s.db, steps });
    await h.ask({ summaryId: id, question: QUESTION });
    await h.ask(
      { summaryId: id, question: QUESTION },
      { headers: { 'x-vercel-ip-country': 'DE' } },
    );
    await h.ask({ summaryId: id, question: `${QUESTION}\nsecond line` });

    const payload = JSON.stringify([...s.events, ...h.events]).toLowerCase();
    expect(h.events.length).toBeGreaterThan(0);
    for (const sentinel of [
      'sentinelquestionword',
      'sentinelanswerword',
      PATH,
      QUERY,
      SUMMARY.toLowerCase(),
      STEER.toLowerCase(),
      id,
      ARTICLE_URL,
      ...h.provider.requests.map((r) => r.userMessage.toLowerCase()),
    ]) {
      expect(payload).not.toContain(sentinel.toLowerCase());
    }
  });
});
