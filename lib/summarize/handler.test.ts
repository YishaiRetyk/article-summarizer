import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ProviderError } from '../llm/provider';
import { hashNetwork } from './ip';
import { APP, ARTICLE_TEXT, createHarness, IP_SECRET, VALID_OUTPUT } from './testing/harness';

const ARTICLE = 'https://news.example.com/world/sea-wall';

/** Asserts a failure: status, code, the exact sentence, the request id, and Retry-After. */
function expectFailure(
  result: Awaited<ReturnType<ReturnType<typeof createHarness>['submit']>>,
  status: number,
  code: string,
  sentence: string,
  retryAfter?: number,
) {
  expect(result.status).toBe(status);
  expect(result.json.error.code).toBe(code);
  expect(result.json.error.message).toBe(sentence);
  expect(result.json.error.requestId).toBe(result.response.headers.get('x-request-id'));
  if (retryAfter === undefined) {
    expect(result.response.headers.get('retry-after')).toBeNull();
    expect(result.json.error.retryAfterSeconds).toBeUndefined();
  } else {
    expect(result.response.headers.get('retry-after')).toBe(String(retryAfter));
    expect(result.json.error.retryAfterSeconds).toBe(retryAfter);
  }
}

const unavailable503 = { fail: new ProviderError('unavailable', 503) };
const invalid = { output: { ...VALID_OUTPUT, takeaway: '' } };
const valid = { output: VALID_OUTPUT };

describe('Criterion 3: every failure the route can produce, with status, code and sentence', () => {
  describe('400 invalid_request at the door', () => {
    test('a body that is not JSON', async () => {
      const h = createHarness();
      expectFailure(
        await h.submit(null, { raw: '{"url":' }),
        400,
        'invalid_request',
        "That request couldn't be read.",
      );
    });
    test('a content type other than JSON', async () => {
      const h = createHarness();
      const result = await h.submit(
        { url: ARTICLE },
        { headers: { 'content-type': 'text/plain' } },
      );
      expectFailure(result, 400, 'invalid_request', "That request couldn't be read.");
    });
    test('a method other than POST', async () => {
      const h = createHarness();
      const result = await h.submit(null, { method: 'GET' });
      expectFailure(result, 400, 'invalid_request', "That request couldn't be read.");
    });
    test('a body over 4 KB', async () => {
      const h = createHarness();
      const result = await h.submit({ url: ARTICLE, pad: 'x'.repeat(4_100) });
      expectFailure(result, 400, 'invalid_request', "That request couldn't be read.");
    });
    test('a url that is not a string, and a steer that is not a string', async () => {
      const h = createHarness();
      for (const body of [{ url: 42 }, {}, [ARTICLE], { url: ARTICLE, steer: 7 }]) {
        expectFailure(
          await h.submit(body),
          400,
          'invalid_request',
          "That request couldn't be read.",
        );
      }
      expect(h.db.calls).toEqual([]);
    });
  });

  test('400 invalid_url', async () => {
    const h = createHarness();
    expectFailure(
      await h.submit({ url: 'not a link' }),
      400,
      'invalid_url',
      "That doesn't look like a link to a web page. Check it and try again.",
    );
  });

  test('400 blocked_address at the door', async () => {
    const h = createHarness();
    expectFailure(
      await h.submit({ url: 'http://127.0.0.1/admin' }),
      400,
      'blocked_address',
      "That address can't be summarized.",
    );
    expect(h.fetches).toEqual([]);
  });

  test('400 blocked_address on a redirect hop, as safeFetch reports it', async () => {
    const h = createHarness({ fetchResult: { ok: false, kind: 'blocked_address' } });
    expectFailure(
      await h.submit({ url: ARTICLE }),
      400,
      'blocked_address',
      "That address can't be summarized.",
    );
  });

  describe('403 forbidden_origin', () => {
    test('an Origin of another host', async () => {
      const h = createHarness();
      const result = await h.submit(
        { url: ARTICLE },
        { headers: { origin: 'https://elsewhere.example' } },
      );
      expectFailure(result, 403, 'forbidden_origin', '');
      expect(h.db.calls).toEqual([]);
    });
    test('Sec-Fetch-Site cross-site', async () => {
      const h = createHarness();
      const result = await h.submit(
        { url: ARTICLE },
        { headers: { 'sec-fetch-site': 'cross-site' } },
      );
      expectFailure(result, 403, 'forbidden_origin', '');
    });
    test('the same origin, and an absent Origin, are allowed', async () => {
      const h = createHarness();
      expect((await h.submit({ url: ARTICLE }, { headers: { origin: APP } })).status).toBe(201);
      expect((await h.submit({ url: ARTICLE })).status).toBe(200);
    });
  });

  test('451 region_unavailable, through the hook issue #8 fills in', async () => {
    const h = createHarness({ regionalCheck: () => ({ code: 'region_unavailable' }) });
    expectFailure(
      await h.submit({ url: ARTICLE }),
      451,
      'region_unavailable',
      "New summaries aren't available in your region.",
    );
    expect(h.provider.requests).toEqual([]);
  });

  test('429 rate_limited', async () => {
    const h = createHarness();
    for (let i = 0; i < 10; i += 1) await h.submit({ url: `${ARTICLE}-${i}` });
    // 17:40 UTC: the hour ends in 20 minutes.
    expectFailure(
      await h.submit({ url: `${ARTICLE}-10` }),
      429,
      'rate_limited',
      'You can summarize 10 links an hour. Try again in 20 minutes.',
      1_200,
    );
  });

  test('503 daily_cap_reached', async () => {
    const h = createHarness({ cap: 0 });
    // 17:40 UTC is 09:40 in Los Angeles: midnight is 14 h 20 min away.
    expectFailure(
      await h.submit({ url: ARTICLE }),
      503,
      'daily_cap_reached',
      'No more summaries can be made today. More in 15 hours (midnight Pacific time). You can still read the list.',
      51_600,
    );
  });

  test('503 llm_quota_exhausted', async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('daily_quota', 429) }] });
    expectFailure(
      await h.submit({ url: ARTICLE }),
      503,
      'llm_quota_exhausted',
      'No more summaries can be made today. More in 15 hours (midnight Pacific time). You can still read the list.',
      51_600,
    );
  });

  const fetchFailures = [
    ['fetch_timeout', 504, 'The site took too long to respond.'],
    ['upstream_not_found', 422, "That page doesn't exist."],
    ['upstream_forbidden', 422, 'The site refused our request.'],
    ['fetch_failed', 502, "We couldn't reach that site."],
    ['page_too_large', 422, 'That page is too large.'],
    ['not_html', 422, "That link isn't a web page."],
  ] as const;
  for (const [kind, status, sentence] of fetchFailures) {
    test(`${status} ${kind}`, async () => {
      const h = createHarness({ fetchResult: { ok: false, kind, upstreamStatus: 404 } });
      expectFailure(await h.submit({ url: ARTICLE }), status, kind, sentence);
      expect(h.provider.requests).toEqual([]);
    });
  }

  test('422 unreadable', async () => {
    const h = createHarness({ extraction: { ok: false, kind: 'unreadable' } });
    expectFailure(
      await h.submit({ url: ARTICLE }),
      422,
      'unreadable',
      'No article text found. The page may need a login or JavaScript.',
    );
  });

  test('503 llm_busy, with Retry-After: 60', async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('rate_limited', 429) }] });
    expectFailure(
      await h.submit({ url: ARTICLE }),
      503,
      'llm_busy',
      'The summarizer is busy. Try again in a minute.',
      60,
    );
  });

  test('502 llm_invalid_output', async () => {
    const h = createHarness({ steps: [invalid] });
    expectFailure(
      await h.submit({ url: ARTICLE }),
      502,
      'llm_invalid_output',
      "The summary couldn't be generated. Try again.",
    );
  });

  test('502 llm_failed, for a misconfigured provider, never retried (spec 18 item 8)', async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('misconfigured', 403) }] });
    expectFailure(
      await h.submit({ url: ARTICLE }),
      502,
      'llm_failed',
      "The summary couldn't be generated. Try again.",
    );
    expect(h.provider.requests).toHaveLength(1);
  });

  test('504 llm_timeout', async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('timeout') }] });
    expectFailure(
      await h.submit({ url: ARTICLE }),
      504,
      'llm_timeout',
      "The summary couldn't be generated. Try again.",
    );
  });

  describe('503 service_unavailable', () => {
    const sentence = 'Summaries are unavailable right now. Try again shortly.';
    test('a server variable is missing', async () => {
      const h = createHarness({ backend: false });
      expectFailure(await h.submit({ url: ARTICLE }), 503, 'service_unavailable', sentence, 30);
    });
    test('the lookup is unavailable', async () => {
      const h = createHarness();
      h.db.failures.lookup = ['unavailable'];
      expectFailure(await h.submit({ url: ARTICLE }), 503, 'service_unavailable', sentence, 30);
    });
    test('the limiter is unavailable: fails closed, nothing fetched', async () => {
      const h = createHarness();
      h.db.failures.preflight = ['unavailable'];
      expectFailure(await h.submit({ url: ARTICLE }), 503, 'service_unavailable', sentence, 30);
      expect(h.fetches).toEqual([]);
    });
    test('the reservation is unavailable', async () => {
      const h = createHarness();
      h.db.failures.reserveAttempt = ['unavailable'];
      expectFailure(await h.submit({ url: ARTICLE }), 503, 'service_unavailable', sentence, 30);
      expect(h.provider.requests).toEqual([]);
    });
    test('no parseable IP: fails closed', async () => {
      const h = createHarness();
      const result = await h.submit(
        { url: ARTICLE },
        { headers: { 'x-vercel-forwarded-for': 'not-an-ip' } },
      );
      expectFailure(result, 503, 'service_unavailable', sentence, 30);
      expect(h.db.calls).toEqual(['lookup']);
    });
  });

  test('503 save_failed, after one retry', async () => {
    const h = createHarness();
    h.db.failures.saveSummary = ['unavailable', 'unavailable'];
    expectFailure(
      await h.submit({ url: ARTICLE }),
      503,
      'save_failed',
      "The summary couldn't be saved. Try again shortly.",
      30,
    );
    expect(h.db.calls.filter((c) => c === 'saveSummary')).toHaveLength(2);
  });

  test('a save that fails once is retried and succeeds', async () => {
    const h = createHarness();
    h.db.failures.saveSummary = ['unavailable'];
    expect((await h.submit({ url: ARTICLE })).status).toBe(201);
  });

  describe('500 internal_error', () => {
    test('a row the database refuses, not retried', async () => {
      const h = createHarness();
      h.db.failures.saveSummary = ['rejected'];
      expectFailure(
        await h.submit({ url: ARTICLE }),
        500,
        'internal_error',
        'Something went wrong. Try again.',
      );
      expect(h.db.calls.filter((c) => c === 'saveSummary')).toHaveLength(1);
    });
    test('anything unforeseen', async () => {
      const h = createHarness({
        extraction: () => {
          throw new Error('boom');
        },
      });
      expectFailure(
        await h.submit({ url: ARTICLE }),
        500,
        'internal_error',
        'Something went wrong. Try again.',
      );
    });
  });
});

describe('Criterion 4: the retry rule, with the fake provider', () => {
  test('two retries for a 503, after 1.5 s then 3 s, each reserving a unit', async () => {
    const h = createHarness({ steps: [unavailable503, unavailable503, valid] });
    const result = await h.submit({ url: ARTICLE });
    expect(result.status).toBe(201);
    expect(h.provider.requests).toHaveLength(3);
    expect(h.sleeps).toEqual([1_500, 3_000]);
    expect(h.db.counter('day')).toBe(3);
    // Each attempt reserves first.
    expect(h.db.calls.filter((c) => c === 'reserveAttempt' || c === 'saveSummary')).toEqual([
      'reserveAttempt',
      'reserveAttempt',
      'reserveAttempt',
      'saveSummary',
    ]);
  });

  test('a 500 is retried like a 503', async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('unavailable', 500) }, valid] });
    expect((await h.submit({ url: ARTICLE })).status).toBe(201);
    expect(h.provider.requests).toHaveLength(2);
  });

  test('a third 503 ends it: three attempts at most', async () => {
    const h = createHarness({ steps: [unavailable503] });
    expect((await h.submit({ url: ARTICLE })).json.error.code).toBe('llm_failed');
    expect(h.provider.requests).toHaveLength(3);
    expect(h.db.counter('day')).toBe(3);
  });

  test('one retry for invalid output, with no wait', async () => {
    const h = createHarness({ steps: [invalid, valid] });
    expect((await h.submit({ url: ARTICLE })).status).toBe(201);
    expect(h.provider.requests).toHaveLength(2);
    expect(h.sleeps).toEqual([]);
    expect(h.db.counter('day')).toBe(2);
  });

  test('a second invalid output ends it', async () => {
    const h = createHarness({ steps: [invalid, invalid, valid] });
    expect((await h.submit({ url: ARTICLE })).json.error.code).toBe('llm_invalid_output');
    expect(h.provider.requests).toHaveLength(2);
  });

  test("empty or unparsable output (the provider's invalid_output) earns the same one retry", async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('invalid_output') }, valid] });
    expect((await h.submit({ url: ARTICLE })).status).toBe(201);
    expect(h.provider.requests).toHaveLength(2);
  });

  test('a 503, an invalid output and a 503 are three attempts, and the end', async () => {
    const h = createHarness({ steps: [unavailable503, invalid, unavailable503, valid] });
    expect((await h.submit({ url: ARTICLE })).json.error.code).toBe('llm_failed');
    expect(h.provider.requests).toHaveLength(3);
  });

  test('no retry for a timeout', async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('timeout') }, valid] });
    expect((await h.submit({ url: ARTICLE })).json.error.code).toBe('llm_timeout');
    expect(h.provider.requests).toHaveLength(1);
  });

  test('no retry for a per-minute 429', async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('rate_limited', 429) }, valid] });
    expect((await h.submit({ url: ARTICLE })).json.error.code).toBe('llm_busy');
    expect(h.provider.requests).toHaveLength(1);
  });

  test('no retry for a daily-quota 429, which closes the day', async () => {
    const h = createHarness({ cap: 20, steps: [{ fail: new ProviderError('daily_quota', 429) }] });
    expect((await h.submit({ url: ARTICLE })).json.error.code).toBe('llm_quota_exhausted');
    expect(h.provider.requests).toHaveLength(1);
    expect(h.db.counter('day')).toBe(20);
    // The next new summary is refused before anything is fetched.
    const next = await h.submit({ url: `${ARTICLE}-2` });
    expect(next.json.error.code).toBe('daily_cap_reached');
    expect(h.fetches).toHaveLength(1);
  });

  test('no retry for another 5xx', async () => {
    const h = createHarness({ steps: [{ fail: new ProviderError('unavailable', 502) }, valid] });
    expect((await h.submit({ url: ARTICLE })).json.error.code).toBe('llm_failed');
    expect(h.provider.requests).toHaveLength(1);
  });

  test('a retry after the 30 s LLM stage is over reserves nothing and answers llm_timeout (round 1, F4)', async () => {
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
      summarize: async () => answers[calls++](),
    };
    const result = await h.submit({ url: ARTICLE });
    expectFailure(result, 504, 'llm_timeout', "The summary couldn't be generated. Try again.");
    expect(calls).toBe(2);
    expect(h.sleeps).toEqual([1_500]);
    expect(h.db.counter('day')).toBe(2);
  });

  test('a retry that finds the daily cap reached is refused without an attempt', async () => {
    const h = createHarness({ cap: 1, steps: [unavailable503, valid] });
    expect((await h.submit({ url: ARTICLE })).json.error.code).toBe('daily_cap_reached');
    expect(h.provider.requests).toHaveLength(1);
  });

  test('the attempt gets the request through the seam, built from the article', async () => {
    const h = createHarness();
    await h.submit({ url: ARTICLE });
    expect(h.provider.requests[0].userMessage).toContain(ARTICLE_TEXT.trim().slice(0, 60));
    expect(h.provider.requests[0].userMessage).toContain('Title: Sea wall approved');
    expect(h.provider.requests[0].userMessage).toContain('There is no steer.');
  });
});

describe('Criterion 5: the per-IP limit and the daily cap', () => {
  test('the eleventh new summary from one IP in an hour is refused with Retry-After', async () => {
    const h = createHarness();
    for (let i = 0; i < 10; i += 1) {
      expect((await h.submit({ url: `${ARTICLE}-${i}` })).status).toBe(201);
    }
    const eleventh = await h.submit({ url: `${ARTICLE}-10` });
    expect(eleventh.status).toBe(429);
    expect(eleventh.json.error.code).toBe('rate_limited');
    expect(Number(eleventh.response.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(h.fetches).toHaveLength(10);
  });

  test('hits do not count against the per-IP limit', async () => {
    const h = createHarness();
    await h.submit({ url: ARTICLE });
    for (let i = 0; i < 15; i += 1) expect((await h.submit({ url: ARTICLE })).status).toBe(200);
    expect(h.db.counter(`ip:${hashNetwork('203.0.113.7', IP_SECRET)}`)).toBe(1);
  });

  test('another IP has its own limit; an IPv6 /64 counts as one', async () => {
    const h = createHarness();
    const v6 = (n: number) => ({ headers: { 'x-vercel-forwarded-for': `2001:db8:1:2::${n}` } });
    for (let i = 0; i < 10; i += 1) await h.submit({ url: `${ARTICLE}-${i}` }, v6(i));
    expect((await h.submit({ url: `${ARTICLE}-10` }, v6(99))).status).toBe(429);
    expect((await h.submit({ url: `${ARTICLE}-10` })).status).toBe(201);
  });

  test('DAILY_REQUEST_CAP=0 refuses every new summary and fetches nothing', async () => {
    const h = createHarness({ cap: 0 });
    for (const url of [ARTICLE, `${ARTICLE}-2`, 'https://other.example.org/a']) {
      const result = await h.submit({ url });
      expect(result.status).toBe(503);
      expect(result.json.error.code).toBe('daily_cap_reached');
    }
    expect(h.fetches).toEqual([]);
    expect(h.provider.requests).toEqual([]);
    expect(h.db.counter('day')).toBe(0);
  });

  test('a cap reached during the day refuses at the read, before the fetch', async () => {
    const h = createHarness({ cap: 2 });
    expect((await h.submit({ url: `${ARTICLE}-1` })).status).toBe(201);
    expect((await h.submit({ url: `${ARTICLE}-2` })).status).toBe(201);
    expect((await h.submit({ url: `${ARTICLE}-3` })).json.error.code).toBe('daily_cap_reached');
    expect(h.fetches).toHaveLength(2);
  });
});

describe('Criterion 7: normalization end to end', () => {
  test('the saved row holds the normalized URL only, and tracking parameters make a hit', async () => {
    const h = createHarness();
    const first = await h.submit({
      url: 'HTTPS://News.Example.com/world/sea-wall?utm_source=x&b=2&a=1&fbclid=abc#comments',
    });
    expect(first.status).toBe(201);
    const normalized = 'https://news.example.com/world/sea-wall?a=1&b=2';
    expect(first.json.summary.url).toBe(normalized);
    expect(h.db.rows.map((r) => r.url)).toEqual([normalized]);
    expect([...h.db.texts.keys()]).toEqual([normalized]);
    expect(h.fetches.map((f) => f.url)).toEqual([normalized]);

    const again = await h.submit({
      url: 'https://news.example.com/world/sea-wall?b=2&gclid=zzz&a=1&utm_medium=email',
    });
    expect(again.status).toBe(200);
    expect(again.json.cached).toBe(true);
    expect(again.json.summary).toEqual(first.json.summary);
    expect(h.fetches).toHaveLength(1);
    expect(h.provider.requests).toHaveLength(1);
  });
});

describe('Criterion 9: no log line holds anything private (sentinels)', () => {
  const PATH = 'sentinelpathsegment';
  const QUERY = 'sentinelqueryvalue';
  const TEXT = 'SentinelArticleWord';
  const TITLE = 'SentinelTitleWord';
  const SUMMARY = 'SentinelSummaryWord';
  const IP = '198.51.100.23';
  const IP_HASH = hashNetwork(IP, IP_SECRET);
  const STEER = 'SentinelSteerWord';
  /** The steer key: the steer lower-cased (spec 6.4). */
  const STEER_KEY = 'sentinelsteerword';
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

  type Outcome = [
    string,
    Parameters<typeof createHarness>[0],
    ((h: ReturnType<typeof createHarness>) => void)?,
  ];
  const outcomes: Outcome[] = [
    ['created', { steps: [{ output }], extraction }],
    ['a retried 503, then created', { steps: [unavailable503, { output }], extraction }],
    ['llm_invalid_output', { steps: [{ output: { ...output, extra: SUMMARY } }], extraction }],
    ['llm_failed', { steps: [{ fail: new ProviderError('misconfigured', 403) }], extraction }],
    ['llm_timeout', { steps: [{ fail: new ProviderError('timeout') }], extraction }],
    ['llm_busy', { steps: [{ fail: new ProviderError('rate_limited', 429) }], extraction }],
    [
      'llm_quota_exhausted',
      { steps: [{ fail: new ProviderError('daily_quota', 429) }], extraction },
    ],
    ['daily_cap_reached', { cap: 0, extraction }],
    ['fetch_failed', { fetchResult: { ok: false, kind: 'fetch_failed' }, extraction }],
    ['unreadable', { extraction: { ok: false, kind: 'unreadable' } }],
    [
      'save_failed',
      { steps: [{ output }], extraction },
      (h) => {
        h.db.failures.saveSummary = ['unavailable', 'unavailable'];
      },
    ],
    [
      'internal_error',
      { steps: [{ output }], extraction },
      (h) => {
        h.db.failures.saveSummary = ['rejected'];
      },
    ],
    [
      'prune failed',
      { steps: [{ output }], extraction },
      (h) => {
        h.db.failures.pruneArticleTexts = ['unavailable'];
      },
    ],
    ['service_unavailable', { backend: false }],
    [
      'a steered row created',
      { steps: [{ output: { ...output, steer_applied: true } }], extraction },
    ],
    [
      'steer_limit_reached at step 5',
      { steps: [{ output }], extraction },
      (h) => {
        h.db.store.countSteeredRows = async () => 5;
      },
    ],
    [
      'steer_limit_reached at the save',
      { steps: [{ output: { ...output, steer_applied: true } }], extraction },
      (h) => {
        h.db.store.saveSummary = async () => ({ steerLimitReached: true });
      },
    ],
    [
      'the echo check fired, then one more attempt',
      {
        steps: [
          { output: { ...output, steer_applied: true, takeaway: `${STEER} is the point.` } },
          { output },
        ],
        extraction,
      },
    ],
  ];

  test.each(outcomes)('%s, then a hit and a rate_limited', async (_name, options, prepare) => {
    const h = createHarness(options);
    prepare?.(h);
    const headers = { 'x-vercel-forwarded-for': IP };
    const responses = [await h.submit({ url, steer: STEER }, { headers })];
    // A hit on the saved row, then the per-IP refusal.
    responses.push(await h.submit({ url, steer: STEER }, { headers }));
    for (let i = 0; i < 11; i += 1) {
      responses.push(await h.submit({ url: `${url}&n=${i}`, steer: STEER }, { headers }));
    }

    const ids = h.db.rows.map((r) => r.id);
    const prompts = h.provider.requests.map((r) => r.userMessage);
    expect(h.logs).toHaveLength(responses.length);
    const sentinels = [
      PATH,
      QUERY,
      TEXT,
      TITLE,
      SUMMARY,
      IP,
      IP_HASH,
      STEER,
      STEER_KEY,
      ...ids,
      ...prompts,
    ];
    for (const line of h.logs) {
      for (const sentinel of sentinels) {
        expect(line).not.toContain(sentinel);
        expect(line.toLowerCase()).not.toContain(sentinel.toLowerCase());
      }
      expect(Object.keys(JSON.parse(line))).toEqual(LOG_FIELDS);
    }
    if (options?.backend !== false) {
      expect(h.logs.join('\n')).toContain('"url_host":"news.example.com"');
    }
  });
});

describe('Criterion 9: a refused steer is not logged either', () => {
  test.each([
    ['www.', 'see www.SentinelRefusedSteer'],
    ['a line break', 'SentinelRefusedSteer\nnext'],
    ['121 characters', `SentinelRefusedSteer ${'x'.repeat(100)}`],
  ])('%s', async (_name, steer) => {
    const h = createHarness();
    const result = await h.submit({ url: 'https://news.example.com/a', steer });
    expect(result.json.error.code).toBe('invalid_steer');
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0].toLowerCase()).not.toContain('sentinelrefusedsteer');
  });
});

const LOG_FIELDS = [
  'request_id',
  'outcome_code',
  'status',
  'hit',
  'url_host',
  'upstream_status',
  'provider',
  'model',
  'attempts',
  'truncated',
  'extracted_chars',
  'steer_sent',
  'steer_applied',
  'stored_text_reused',
  'prune_failed',
  'durations_ms',
];

describe('The responses and the log line of spec 6.1 and 6.12', () => {
  test('a new summary is 201 with cached false; the same again is a hit with cached true', async () => {
    const h = createHarness();
    const first = await h.submit({ url: ARTICLE });
    expect(first.status).toBe(201);
    expect(first.json).toEqual({
      summary: h.db.rows[0],
      cached: false,
      requestId: first.response.headers.get('x-request-id'),
    });
    const counters = h.db.counter('day');
    const second = await h.submit({ url: ARTICLE });
    expect(second.status).toBe(200);
    expect(second.json.cached).toBe(true);
    expect(second.json.summary).toEqual(first.json.summary);
    // A hit makes no fetch and no LLM call, and charges no counter.
    expect(h.fetches).toHaveLength(1);
    expect(h.provider.requests).toHaveLength(1);
    expect(h.db.counter('day')).toBe(counters);
    expect(h.db.calls.slice(-1)).toEqual(['lookup']);
    expect(JSON.parse(h.logs[1])).toMatchObject({ outcome_code: 'hit', hit: true, status: 200 });
  });

  test('the summary is the row as the list read returns it: nine columns, no steer_key', async () => {
    const h = createHarness();
    const nine = [
      'id',
      'url',
      'steer',
      'title',
      'language',
      'takeaway',
      'key_points',
      'truncated',
      'created_at',
    ];
    expect(Object.keys((await h.submit({ url: ARTICLE })).json.summary).sort()).toEqual(
      nine.sort(),
    );
    expect(Object.keys((await h.submit({ url: ARTICLE })).json.summary).sort()).toEqual(
      nine.sort(),
    );
  });

  test("safeFetch's media type reaches extraction: a page served as XHTML is read as XHTML", async () => {
    const xhtml = createHarness({ mediaType: 'application/xhtml+xml' });
    await xhtml.submit({ url: ARTICLE });
    expect(xhtml.extractions.map((e) => e.mediaType)).toEqual(['application/xhtml+xml']);
    const html = createHarness();
    await html.submit({ url: ARTICLE });
    expect(html.extractions.map((e) => e.mediaType)).toEqual(['text/html']);
  });

  test('a lost race is 200 with cached false and outcome lost_race (spec 18 item 6)', async () => {
    const h = createHarness();
    await h.submit({ url: ARTICLE });
    // Another submission saved the row between this one's lookup and its save.
    const lookup = h.deps.backend!.store.lookup;
    h.deps.backend!.store.lookup = async () => null;
    const result = await h.submit({ url: ARTICLE });
    h.deps.backend!.store.lookup = lookup;
    expect(result.status).toBe(200);
    expect(result.json.cached).toBe(false);
    expect(JSON.parse(h.logs[1]).outcome_code).toBe('lost_race');
  });

  test('X-Request-Id is on every response, success or failure, and is a fresh id', async () => {
    const h = createHarness();
    const ok = await h.submit({ url: ARTICLE });
    const bad = await h.submit({ url: 'nope' });
    const ids = [ok, bad].map((r) => r.response.headers.get('x-request-id'));
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).not.toBe(ids[0]);
    expect(ok.json.requestId).toBe(ids[0]);
  });

  test('stored text is reused: no fetch and no extraction for a URL whose text is saved', async () => {
    const h = createHarness();
    await h.db.store.saveSummary(
      {
        url: 'https://news.example.com/stored',
        steer: 'x',
        steerKey: 'x',
        title: 'Stored title',
        language: 'en',
        takeaway: 't',
        keyPoints: ['a', 'b', 'c'],
        truncated: true,
        text: ARTICLE_TEXT,
      },
      AbortSignal.timeout(1_000),
    );
    const result = await h.submit({ url: 'https://news.example.com/stored' });
    expect(result.status).toBe(201);
    expect(result.json.summary).toMatchObject({ title: 'Stored title', truncated: true });
    expect(h.fetches).toEqual([]);
    expect(h.extractions).toEqual([]);
    expect(JSON.parse(h.logs[0]).stored_text_reused).toBe(true);
  });

  test("the fetch gets the request's own origin as the app URL, and the route's deadline", async () => {
    const h = createHarness();
    await h.submit({ url: ARTICLE });
    expect(h.fetches[0].options.appUrl).toBe(APP);
    expect(h.fetches[0].options.signal).toBeInstanceOf(AbortSignal);
  });

  test('the texts are pruned to the newest 3,000 after a save that created a row', async () => {
    const h = createHarness();
    await h.submit({ url: ARTICLE });
    await h.submit({ url: ARTICLE });
    expect(h.db.calls.filter((c) => c === 'pruneArticleTexts')).toHaveLength(1);
    expect(JSON.parse(h.logs[0]).prune_failed).toBe(false);
    expect(JSON.parse(h.logs[1]).prune_failed).toBeNull();
  });

  test('a failing prune does not change a 201, and is logged', async () => {
    const h = createHarness();
    h.db.failures.pruneArticleTexts = ['unavailable'];
    const result = await h.submit({ url: ARTICLE });
    expect(result.status).toBe(201);
    expect(result.json.summary).toEqual(h.db.rows[0]);
    expect(JSON.parse(h.logs[0])).toMatchObject({ prune_failed: true, outcome_code: 'created' });
  });

  test('one log line per request, with the fields of spec 6.12', async () => {
    const h = createHarness({ steps: [unavailable503, valid] });
    await h.submit({ url: ARTICLE });
    expect(h.logs).toHaveLength(1);
    const line = JSON.parse(h.logs[0]);
    expect(Object.keys(line)).toEqual(LOG_FIELDS);
    expect(line).toMatchObject({
      outcome_code: 'created',
      status: 201,
      hit: false,
      url_host: 'news.example.com',
      upstream_status: 200,
      provider: 'fake',
      model: 'fake-model',
      attempts: 2,
      truncated: false,
      extracted_chars: ARTICLE_TEXT.length,
      stored_text_reused: false,
    });
    expect(line.durations_ms.llm).toBe(1_500);
  });
});
