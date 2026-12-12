import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { propertyNames } from '../analytics/events';
import { ProviderError } from '../llm/provider';
import { hashNetwork } from './ip';
import { ARTICLE_TEXT, createHarness, IP_SECRET, VALID_OUTPUT } from './testing/harness';

/**
 * Issue #8, criteria 1, 3, 4 and 5 on the summary route: the regional refusal, the events of spec
 * 10 (one terminal event per response, one attempt event per LLM attempt, with exactly the
 * properties of 10.2), the sentinels, and identity.
 */

const ARTICLE = 'https://news.example.com/world/sea-wall';
const BROWSER = '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d';
const SESSION = '019b1f2e-4444-7a5b-8c6d-7e8f9a0b1c2d';

type Harness = ReturnType<typeof createHarness>;
type Result = Awaited<ReturnType<Harness['submit']>>;

/** The events of one response, found by its request id. */
function eventsOf(h: Harness, result: Result) {
  const id = result.response.headers.get('x-request-id');
  const mine = h.events.filter((e) => e.properties.request_id === id);
  return {
    terminal: mine.filter((e) => e.event.startsWith('summary_request_')),
    attempts: mine.filter((e) => e.event.startsWith('gemini_summary_')),
    all: mine,
  };
}

/** Exactly the keys of spec 10.2 for that event, with the conditional ones that apply. */
function expectKeys(event: { event: string; properties: object }, extra: string[] = []) {
  const { always } = propertyNames(event.event as never);
  expect(Object.keys(event.properties).sort()).toEqual([...always, ...extra].sort());
}

const valid = { output: VALID_OUTPUT };
const invalid = { output: { ...VALID_OUTPUT, takeaway: '' } };
const fail = (kind: ConstructorParameters<typeof ProviderError>[0], status?: number) => ({
  fail: new ProviderError(kind, status),
});

type Row = {
  code: string;
  status: number;
  options?: Parameters<typeof createHarness>[0];
  prepare?: (h: Harness) => Promise<void> | void;
  body?: unknown;
  init?: Parameters<Harness['submit']>[1];
  /** Each attempt: `success`, or the failure's `error_kind`. */
  attempts: string[];
  /** Whether validation passed, so the host may leave. */
  host: boolean;
  more?: Record<string, unknown>;
};

const ROWS: Row[] = [
  { code: 'invalid_request', status: 400, init: { raw: '{"url":' }, attempts: [], host: false },
  { code: 'invalid_url', status: 400, body: { url: 'not a link' }, attempts: [], host: false },
  {
    code: 'invalid_steer',
    status: 400,
    body: { url: ARTICLE, steer: 'see www.example.com' },
    attempts: [],
    host: false,
    more: { has_steer: true },
  },
  {
    code: 'blocked_address',
    status: 400,
    body: { url: 'http://127.0.0.1/admin' },
    attempts: [],
    host: false,
  },
  {
    code: 'forbidden_origin',
    status: 403,
    init: { headers: { origin: 'https://elsewhere.example' } },
    attempts: [],
    host: false,
  },
  {
    code: 'region_unavailable',
    status: 451,
    init: { headers: { 'x-vercel-ip-country': 'DE' } },
    attempts: [],
    host: true,
  },
  {
    code: 'steer_limit_reached',
    status: 409,
    body: { url: ARTICLE, steer: 'six' },
    prepare: (h) => {
      h.db.store.countSteeredRows = async () => 5;
    },
    attempts: [],
    host: true,
    more: { has_steer: true },
  },
  {
    code: 'rate_limited',
    status: 429,
    body: { url: `${ARTICLE}-10` },
    prepare: async (h) => {
      for (let i = 0; i < 10; i += 1) await h.submit({ url: `${ARTICLE}-${i}` });
    },
    attempts: [],
    host: true,
  },
  { code: 'daily_cap_reached', status: 503, options: { cap: 0 }, attempts: [], host: true },
  {
    code: 'llm_quota_exhausted',
    status: 503,
    options: { steps: [fail('daily_quota', 429)] },
    attempts: ['daily_quota'],
    host: true,
  },
  ...(
    [
      ['fetch_timeout', 504],
      ['upstream_not_found', 422],
      ['upstream_forbidden', 422],
      ['fetch_failed', 502],
      ['page_too_large', 422],
      ['not_html', 422],
    ] as const
  ).map(([code, status]): Row => ({
    code,
    status,
    options: { fetchResult: { ok: false, kind: code, upstreamStatus: 404 } },
    attempts: [],
    host: true,
    more: { upstream_status: 404 },
  })),
  {
    code: 'unreadable',
    status: 422,
    options: { extraction: { ok: false, kind: 'unreadable' } },
    attempts: [],
    host: true,
    more: { upstream_status: 200 },
  },
  {
    code: 'llm_busy',
    status: 503,
    options: { steps: [fail('rate_limited', 429)] },
    attempts: ['rate_limited'],
    host: true,
  },
  {
    code: 'llm_invalid_output',
    status: 502,
    options: { steps: [invalid] },
    attempts: ['invalid_output', 'invalid_output'],
    host: true,
  },
  {
    code: 'llm_failed',
    status: 502,
    options: {
      steps: [fail('unavailable', 503), fail('unavailable', 503), fail('unavailable', 503)],
    },
    attempts: ['unavailable', 'unavailable', 'unavailable'],
    host: true,
  },
  {
    code: 'llm_timeout',
    status: 504,
    options: { steps: [fail('timeout')] },
    attempts: ['timeout'],
    host: true,
  },
  {
    code: 'service_unavailable',
    status: 503,
    options: { backend: false },
    attempts: [],
    // Missing configuration fails closed before the URL is validated.
    host: false,
    more: { provider: null, model: null },
  },
  {
    code: 'save_failed',
    status: 503,
    prepare: (h) => {
      h.db.failures.saveSummary = ['unavailable', 'unavailable'];
    },
    attempts: ['success'],
    host: true,
  },
  {
    code: 'internal_error',
    status: 500,
    prepare: (h) => {
      h.db.failures.saveSummary = ['rejected'];
    },
    attempts: ['success'],
    host: true,
    more: { error_class: 'StoreError' },
  },
];

describe('Criterion 3: one test per row of the failure table of spec 6.11, with its events', () => {
  test('every row of the table is here', async () => {
    const { FAILURES } = await import('./errors');
    expect(ROWS.map((r) => r.code).sort()).toEqual(Object.keys(FAILURES).sort());
  });

  test.each(ROWS)('$status $code', async (row) => {
    const h = createHarness(row.options);
    await row.prepare?.(h);
    const result = await h.submit(row.body ?? { url: ARTICLE }, row.init);
    expect(result.status).toBe(row.status);
    expect(result.json.error.code).toBe(row.code);

    const { terminal, attempts } = eventsOf(h, result);
    expect(terminal).toHaveLength(1);
    const [event] = terminal;
    expect(event.event).toBe('summary_request_failure');
    expectKeys(event, row.code === 'internal_error' ? ['error_class'] : []);
    expect(event.distinctId).toBe(`server:${result.json.error.requestId}`);
    expect(event.properties).toMatchObject({
      environment: 'preview',
      is_proof: false,
      request_id: result.json.error.requestId,
      has_browser_id: false,
      outcome_code: row.code,
      http_status: row.status,
      url_host: row.host ? 'news.example.com' : null,
      attempts: row.attempts.length,
      provider: 'fake',
      model: 'fake-model',
      ...row.more,
    });
    expect(Number.isSafeInteger(event.properties.duration_ms)).toBe(true);

    expect(attempts.map((a) => a.properties.error_kind ?? 'success')).toEqual(row.attempts);
    for (const [i, attempt] of attempts.entries()) {
      const success = row.attempts[i] === 'success';
      expect(attempt.event).toBe(success ? 'gemini_summary_success' : 'gemini_summary_failure');
      expectKeys(attempt);
      expect(attempt.properties).toMatchObject({
        request_id: result.json.error.requestId,
        attempt: i + 1,
        success,
        provider: 'fake',
        model: 'fake-model',
        has_steer: false,
        truncated: false,
      });
    }
  });

  test('anything unforeseen: internal_error with the class name only, never the message', async () => {
    const h = createHarness({
      extraction: () => {
        throw new RangeError('https://news.example.com/world/sea-wall?secret=1');
      },
    });
    const result = await h.submit({ url: ARTICLE });
    const [event] = eventsOf(h, result).terminal;
    expect(event.properties.error_class).toBe('RangeError');
    expect(JSON.stringify(event)).not.toContain('secret');
  });
});

describe('Criterion 3: the successes, and the attempts above the seam', () => {
  test('created: one success event, cached false, and one attempt event with the tokens', async () => {
    const h = createHarness({
      steps: [{ ...valid, usage: { inputTokens: 1_200, outputTokens: 90 } }],
    });
    const result = await h.submit({ url: ARTICLE });
    expect(result.status).toBe(201);
    const { terminal, attempts } = eventsOf(h, result);
    expect(terminal).toHaveLength(1);
    expect(terminal[0].event).toBe('summary_request_success');
    expectKeys(terminal[0]);
    expect(terminal[0].properties).toMatchObject({
      outcome_code: 'created',
      http_status: 201,
      cached: false,
      url_host: 'news.example.com',
      upstream_status: 200,
      attempts: 1,
      truncated: false,
      extracted_chars: ARTICLE_TEXT.length,
      has_steer: false,
      steer_applied: false,
      text_reused: false,
    });
    for (const step of [
      'duration_ms',
      'lookup_ms',
      'limits_ms',
      'fetch_ms',
      'extract_ms',
      'llm_ms',
      'save_ms',
    ]) {
      expect(Number.isSafeInteger(terminal[0].properties[step]), step).toBe(true);
    }
    expect(attempts).toHaveLength(1);
    expect(attempts[0].event).toBe('gemini_summary_success');
    expect(attempts[0].properties).toMatchObject({
      attempt: 1,
      success: true,
      input_tokens: 1_200,
      output_tokens: 90,
    });
  });

  test('criterion 7 in a test: a resubmission is a hit with no attempt events', async () => {
    const h = createHarness();
    await h.submit({ url: ARTICLE });
    const again = await h.submit({ url: ARTICLE });
    const { terminal, attempts } = eventsOf(h, again);
    expect(terminal).toHaveLength(1);
    expect(terminal[0].properties).toMatchObject({
      outcome_code: 'hit',
      http_status: 200,
      cached: true,
      attempts: 0,
      fetch_ms: null,
      llm_ms: null,
      save_ms: null,
    });
    expect(attempts).toEqual([]);
  });

  test('a lost race is a success with cached false and outcome lost_race', async () => {
    const h = createHarness();
    await h.submit({ url: ARTICLE });
    const lookup = h.db.store.lookup;
    let first = true;
    h.db.store.lookup = async (...args) => {
      if (first) {
        first = false;
        return null;
      }
      return lookup(...args);
    };
    const result = await h.submit({ url: ARTICLE });
    expect(eventsOf(h, result).terminal[0].properties).toMatchObject({
      outcome_code: 'lost_race',
      http_status: 200,
      cached: false,
      attempts: 1,
    });
  });

  test('a retried 503, an invalid output, then a valid one: one event per attempt, in order', async () => {
    const h = createHarness({ steps: [fail('unavailable', 503), invalid, valid] });
    const result = await h.submit({ url: ARTICLE });
    expect(result.status).toBe(201);
    const { attempts, terminal } = eventsOf(h, result);
    expect(attempts.map((a) => [a.event, a.properties.attempt, a.properties.error_kind])).toEqual([
      ['gemini_summary_failure', 1, 'unavailable'],
      ['gemini_summary_failure', 2, 'invalid_output'],
      ['gemini_summary_success', 3, undefined],
    ]);
    expect(terminal[0].properties.attempts).toBe(3);
    // Each attempt event comes before the terminal event and carries the time it happened.
    const times = eventsOf(h, result).all.map((e) => e.at);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  test('a steered summary: has_steer on the terminal and the attempt events, steer_applied', async () => {
    const h = createHarness({ steps: [{ output: { ...VALID_OUTPUT, steer_applied: true } }] });
    await h.submit({ url: ARTICLE });
    const result = await h.submit({ url: ARTICLE, steer: 'Focus on the storms' });
    const { terminal, attempts } = eventsOf(h, result);
    expect(terminal[0].properties).toMatchObject({
      has_steer: true,
      steer_applied: true,
      text_reused: true,
      fetch_ms: null,
      extract_ms: null,
    });
    expect(attempts[0].properties.has_steer).toBe(true);
  });
});

describe('Criterion 3: an LLM stage that is over reserves nothing and records no attempt', () => {
  test('two attempts recorded, then llm_timeout: one terminal event, no event for the attempt never made', async () => {
    // 15 s and a 503, the 1.5 s wait, then 14 s and invalid output: 30.5 s of the stage are gone.
    const h = createHarness();
    const answers = [
      () => {
        h.advance(15_000);
        throw new ProviderError('unavailable', 503);
      },
      () => {
        h.advance(14_000);
        return { output: { ...VALID_OUTPUT, takeaway: '' } };
      },
      () => ({ output: VALID_OUTPUT }),
    ];
    let calls = 0;
    h.deps.backend!.provider = {
      name: 'fake',
      model: 'fake-model',
      generate: async () => answers[calls++](),
    };
    const result = await h.submit({ url: ARTICLE });
    expect(result.json.error.code).toBe('llm_timeout');
    expect(calls).toBe(2);
    const { terminal, attempts } = eventsOf(h, result);
    expect(terminal).toHaveLength(1);
    expect(terminal[0].properties).toMatchObject({
      outcome_code: 'llm_timeout',
      http_status: 504,
      attempts: 2,
    });
    expect(attempts.map((a) => [a.properties.attempt, a.properties.error_kind])).toEqual([
      [1, 'unavailable'],
      [2, 'invalid_output'],
    ]);
  });
});

describe('Criterion 3: the echo check, run first on every steered output', () => {
  test('an echoing output, then the extra unsteered attempt: two attempt events, one terminal event', async () => {
    const steer = 'Mention the zeppelin';
    const h = createHarness({
      steps: [
        {
          output: {
            ...VALID_OUTPUT,
            steer_applied: true,
            takeaway: 'The zeppelin sea wall goes ahead.',
          },
        },
        { output: VALID_OUTPUT },
      ],
    });
    const result = await h.submit({ url: ARTICLE, steer });
    expect(result.status).toBe(201);
    expect(result.json.steerIgnored).toBe(true);
    const { terminal, attempts } = eventsOf(h, result);
    expect(terminal).toHaveLength(1);
    expect(terminal[0].properties).toMatchObject({
      outcome_code: 'created',
      attempts: 2,
      has_steer: true,
      steer_applied: false,
    });
    // Each attempt is recorded once; the extra attempt's prompt carries no steer.
    expect(
      attempts.map((a) => [a.properties.attempt, a.properties.success, a.properties.has_steer]),
    ).toEqual([
      [1, true, true],
      [2, true, false],
    ]);
  });
});

describe('Criterion 1: the regional refusal on the summary route', () => {
  const DE = { headers: { 'x-vercel-ip-country': 'DE' } };

  test('a refused code gets 451 with no counter charged, no fetch and no provider call', async () => {
    for (const country of ['DE', 'fr', 'GB', 'CH', 'NO', 'RE']) {
      const h = createHarness();
      const result = await h.submit(
        { url: ARTICLE },
        { headers: { 'x-vercel-ip-country': country } },
      );
      expect(result.status, country).toBe(451);
      expect(result.json.error.code).toBe('region_unavailable');
      expect(h.db.calls).toEqual(['lookup']);
      expect(h.db.counters.size).toBe(0);
      expect(h.fetches).toEqual([]);
      expect(h.provider.requests).toEqual([]);
    }
  });

  test('a steered submission is refused before its steer limit is counted', async () => {
    const h = createHarness();
    const result = await h.submit({ url: ARTICLE, steer: 'For a beginner' }, DE);
    expect(result.status).toBe(451);
    expect(h.db.calls).toEqual(['lookup']);
  });

  test('the same request for a saved pair is still a hit', async () => {
    const h = createHarness();
    await h.submit({ url: ARTICLE });
    const calls = h.db.calls.length;
    const result = await h.submit({ url: ARTICLE }, DE);
    expect(result.status).toBe(200);
    expect(result.json.cached).toBe(true);
    expect(h.db.calls.slice(calls)).toEqual(['lookup']);
    expect(h.provider.requests).toHaveLength(1);
  });

  test('a request with no country header is served', async () => {
    const h = createHarness();
    expect((await h.submit({ url: ARTICLE })).status).toBe(201);
  });
});

describe('Criterion 5: identity (spec 10.3)', () => {
  test("the browser's ids become the distinct id and $session_id, and isProof is copied", async () => {
    const h = createHarness();
    const result = await h.submit({
      url: ARTICLE,
      distinctId: BROWSER,
      sessionId: SESSION,
      isProof: true,
    });
    expect(result.status).toBe(201);
    for (const event of eventsOf(h, result).all) {
      expect(event.distinctId).toBe(BROWSER);
      expect(event.properties).toMatchObject({
        has_browser_id: true,
        $session_id: SESSION,
        is_proof: true,
      });
      expectKeys(event, ['$session_id']);
    }
  });

  test.each([
    ['missing', {}],
    ['malformed', { distinctId: 'not an id', sessionId: 'nor this' }],
    ['of the wrong type', { distinctId: 7, sessionId: ['x'], isProof: 'true' }],
  ])(
    'a %s browser id: the request proceeds, and its events use server:<request_id>',
    async (_n, ids) => {
      const h = createHarness();
      const result = await h.submit({ url: ARTICLE, ...ids });
      expect(result.status).toBe(201);
      const requestId = result.json.requestId;
      const all = eventsOf(h, result).all;
      expect(all.length).toBeGreaterThanOrEqual(2);
      for (const event of all) {
        expect(event.distinctId).toBe(`server:${requestId}`);
        expect(event.properties.has_browser_id).toBe(false);
        expect(event.properties.is_proof).toBe(false);
        expect(event.properties).not.toHaveProperty('$session_id');
      }
    },
  );

  test('a refusal at the door before the body is read still has its one event, server:<request_id>', async () => {
    const h = createHarness();
    const result = await h.submit(
      { url: ARTICLE, distinctId: BROWSER },
      { headers: { 'content-type': 'text/plain' } },
    );
    const { terminal } = eventsOf(h, result);
    expect(terminal).toHaveLength(1);
    expect(terminal[0].distinctId).toBe(`server:${result.json.error.requestId}`);
  });
});

describe('Criterion 4: no event holds anything private (sentinels)', () => {
  const PATH = 'sentinelpathsegment';
  const QUERY = 'sentinelqueryvalue';
  const TEXT = 'SentinelArticleWord';
  const TITLE = 'SentinelTitleWord';
  const SUMMARY = 'SentinelSummaryWord';
  const STEER = 'SentinelSteerWord';
  const IP = '198.51.100.23';
  const url = `https://news.example.com/${PATH}/story?q=${QUERY}`;
  const text = `${ARTICLE_TEXT} ${TEXT}.`;
  const output = {
    ...VALID_OUTPUT,
    takeaway: `${SUMMARY} is the point.`,
    key_points: [`${SUMMARY} one.`, `${SUMMARY} two.`, `${SUMMARY} three.`],
  };
  const extraction = {
    ok: true as const,
    title: TITLE,
    text,
    truncated: false,
    chars: text.length,
  };

  test.each([
    ['created, steered', [{ output: { ...output, steer_applied: true } }]],
    ['an ignored steer', [{ output }]],
    ['invalid output twice', [{ output: { ...output, extra: SUMMARY } }]],
    [
      'the echo check fired',
      [{ output: { ...output, steer_applied: true, takeaway: `${STEER} is it.` } }, { output }],
    ],
    ['a provider failure', [{ fail: new ProviderError('unavailable', 500) }]],
  ])('%s, then a hit and a refusal', async (_name, steps) => {
    const h = createHarness({ steps, extraction });
    const headers = { 'x-vercel-forwarded-for': IP };
    await h.submit({ url, steer: STEER }, { headers });
    await h.submit({ url, steer: STEER }, { headers });
    await h.submit({ url, steer: STEER }, { headers: { ...headers, 'x-vercel-ip-country': 'DE' } });
    await h.submit({ url: `${url}&x=1`, steer: `${STEER} www.x` }, { headers });

    const sentinels = [
      PATH,
      QUERY,
      TEXT,
      TITLE,
      SUMMARY,
      STEER,
      IP,
      hashNetwork(IP, IP_SECRET),
      ...h.db.rows.map((r) => r.id),
      ...h.provider.requests.map((r) => r.userMessage),
    ];
    expect(h.events.length).toBeGreaterThan(0);
    const payload = JSON.stringify(h.events).toLowerCase();
    for (const sentinel of sentinels) expect(payload).not.toContain(sentinel.toLowerCase());
  });
});
