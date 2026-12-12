import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { handleSummarize } from './handler';
import { hashNetwork } from './ip';
import { APP, ARTICLE_TEXT, createHarness, IP_SECRET, VALID_OUTPUT } from './testing/harness';

/**
 * Issue #28: four hardenings of the summary route, from an extra security pass over the server
 * code. Criterion 1, the ignored steer; 2, text the database cannot store; 3, the body reader's
 * deadline; 4, the client address.
 */

const ARTICLE = 'https://news.example.com/world/sea-wall';

type Harness = ReturnType<typeof createHarness>;

const log = (h: Harness, i = -1) => JSON.parse(h.logs.at(i)!);
const terminal = (h: Harness) => h.events.filter((e) => e.event.startsWith('summary_request_'));
const attempts = (h: Harness) =>
  h.events
    .filter((e) => e.event.startsWith('gemini_summary_'))
    .map((e) => [
      e.properties.attempt,
      e.properties.error_kind ?? 'success',
      e.properties.has_steer,
    ]);

/** Saves the URL's ordinary row straight into the fake database, as an earlier submission would. */
async function seedOrdinary(h: Harness) {
  await h.db.store.saveSummary(
    {
      url: ARTICLE,
      steer: '',
      steerKey: '',
      title: 'Sea wall approved',
      language: 'en',
      takeaway: 'Seeded ordinary takeaway.',
      keyPoints: ['a', 'b', 'c'],
      truncated: false,
      text: ARTICLE_TEXT,
    },
    AbortSignal.timeout(1_000),
  );
  h.db.calls.length = 0;
  return { ...h.db.rows[0] };
}

describe('Criterion 1: the output of a steered call is never saved as the ordinary row', () => {
  /** The model says it ignored the steer; the echo check finds no word of the steer. */
  const IGNORED = {
    output: {
      ...VALID_OUTPUT,
      steer_applied: false,
      takeaway: 'Le mur de la mer est approuvé après trois ans de débat.',
    },
  };
  const ORDINARY = { output: VALID_OUTPUT };

  test('no ordinary row: one more attempt without the steer, and only its output is saved', async () => {
    const h = createHarness({ steps: [IGNORED, ORDINARY] });
    const result = await h.submit({ url: ARTICLE, steer: 'write it in French' });
    expect(result.status).toBe(201);
    expect(result.json).toMatchObject({ cached: false, steerIgnored: true });
    expect(result.json.summary).toMatchObject({ steer: '', takeaway: VALID_OUTPUT.takeaway });
    expect(h.provider.requests).toHaveLength(2);
    expect(h.provider.requests[0].userMessage).toContain('<steer>');
    expect(h.provider.requests[1].userMessage).not.toContain('<steer>');
    // Each attempt reserved its own unit.
    expect(h.db.counter('day')).toBe(2);
    expect(h.db.rows.map((r) => [r.steer, r.takeaway])).toEqual([['', VALID_OUTPUT.takeaway]]);
    expect(log(h)).toMatchObject({
      outcome_code: 'created',
      status: 201,
      attempts: 2,
      steer_sent: true,
      steer_applied: false,
    });
    // One terminal event; one event per attempt, the second with no steer.
    expect(terminal(h)).toHaveLength(1);
    expect(terminal(h)[0].properties).toMatchObject({
      outcome_code: 'created',
      attempts: 2,
      has_steer: true,
      steer_applied: false,
    });
    expect(attempts(h)).toEqual([
      [1, 'success', true],
      [2, 'success', false],
    ]);
  });

  test('an ordinary row saved: it is returned, nothing is saved, no further attempt', async () => {
    const h = createHarness({ steps: [IGNORED, ORDINARY] });
    const ordinary = await seedOrdinary(h);
    const result = await h.submit({ url: ARTICLE, steer: 'write it in French' });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ cached: false, steerIgnored: true });
    expect(result.json.summary).toEqual(ordinary);
    expect(h.db.calls).not.toContain('saveSummary');
    expect(h.db.rows).toHaveLength(1);
    expect(h.provider.requests).toHaveLength(1);
    expect(log(h)).toMatchObject({ outcome_code: 'lost_race', attempts: 1, steer_applied: false });
    expect(terminal(h)).toHaveLength(1);
    expect(attempts(h)).toEqual([[1, 'success', true]]);
  });

  test('a steer of digits only, echoed into the takeaway with steer_applied false: never saved', async () => {
    // The echo check compares words of letters, so "731" passes it.
    const PLANTED = {
      output: { ...VALID_OUTPUT, steer_applied: false, takeaway: 'The sea wall rises 731 metres.' },
    };
    expect(ARTICLE_TEXT).not.toContain('731');
    const h = createHarness({ steps: [PLANTED, ORDINARY] });
    const result = await h.submit({ url: ARTICLE, steer: '731' });
    expect(result.status).toBe(201);
    expect(result.json.steerIgnored).toBe(true);
    expect(result.json.summary.takeaway).toBe(VALID_OUTPUT.takeaway);
    expect(h.db.rows.some((r) => r.takeaway.includes('731'))).toBe(false);
    expect(h.provider.requests[1].userMessage).not.toContain('731');
  });

  test('the same, with the ordinary row saved: the row is returned, the planted takeaway never saved', async () => {
    const PLANTED = {
      output: { ...VALID_OUTPUT, steer_applied: false, takeaway: 'The sea wall rises 731 metres.' },
    };
    const h = createHarness({ steps: [PLANTED] });
    const ordinary = await seedOrdinary(h);
    const result = await h.submit({ url: ARTICLE, steer: '731' });
    expect(result.status).toBe(200);
    expect(result.json.summary).toEqual(ordinary);
    expect(h.db.rows.some((r) => r.takeaway.includes('731'))).toBe(false);
  });

  test('the further attempt shares the attempt limit: after three attempts none is left', async () => {
    const { ProviderError } = await import('../llm/provider');
    const busy = { fail: new ProviderError('unavailable', 503) };
    const h = createHarness({ steps: [busy, busy, IGNORED] });
    const result = await h.submit({ url: ARTICLE, steer: 'write it in French' });
    expect(result.status).toBe(502);
    expect(result.json.error.code).toBe('llm_invalid_output');
    expect(h.provider.requests).toHaveLength(3);
    expect(h.db.rows).toEqual([]);
    expect(terminal(h)).toHaveLength(1);
    expect(attempts(h)).toHaveLength(3);
  });

  test('the further attempt follows the reservation rule: the daily cap refuses it, nothing saved', async () => {
    const h = createHarness({ steps: [IGNORED, ORDINARY], cap: 1 });
    const result = await h.submit({ url: ARTICLE, steer: 'write it in French' });
    expect(result.status).toBe(503);
    expect(result.json.error.code).toBe('daily_cap_reached');
    expect(h.provider.requests).toHaveLength(1);
    expect(h.db.rows).toEqual([]);
  });

  test('the further attempt after the LLM stage is over reserves nothing: llm_timeout', async () => {
    const h = createHarness();
    let calls = 0;
    h.deps.backend!.provider = {
      name: 'fake',
      model: 'fake-model',
      generate: async () => {
        calls += 1;
        h.advance(30_000);
        return structuredClone(IGNORED);
      },
    };
    const result = await h.submit({ url: ARTICLE, steer: 'write it in French' });
    expect(result.status).toBe(504);
    expect(result.json.error.code).toBe('llm_timeout');
    expect(calls).toBe(1);
    expect(h.db.counter('day')).toBe(1);
    expect(h.db.rows).toEqual([]);
  });
});

describe('Criterion 2: a NUL or an unpaired surrogate in the output is invalid output', () => {
  const BAD = {
    'a NUL': 'The sea wall goes ahead.\u0000',
    'a lone high surrogate': 'The sea wall goes ahead \uD83D.',
    'a lone low surrogate': 'The sea wall goes ahead \uDE00.',
  };
  const cases = Object.entries(BAD).flatMap(([what, text]) => [
    [`${what} in the takeaway`, { ...VALID_OUTPUT, takeaway: text }],
    [
      `${what} in a key point`,
      {
        ...VALID_OUTPUT,
        key_points: [VALID_OUTPUT.key_points[0], text, VALID_OUTPUT.key_points[2]],
      },
    ],
  ]) as [string, unknown][];

  test.each(cases)('%s: counted as an attempt, retried, and never saved', async (_name, output) => {
    const h = createHarness({ steps: [{ output }, { output: VALID_OUTPUT }] });
    const result = await h.submit({ url: ARTICLE });
    expect(result.status).toBe(201);
    expect(result.json.summary.takeaway).toBe(VALID_OUTPUT.takeaway);
    expect(h.provider.requests).toHaveLength(2);
    expect(h.db.counter('day')).toBe(2);
    expect(log(h)).toMatchObject({ outcome_code: 'created', attempts: 2 });
    expect(attempts(h)).toEqual([
      [1, 'invalid_output', false],
      [2, 'success', false],
    ]);
  });

  test('twice in a row: llm_invalid_output, nothing handed to the save', async () => {
    const h = createHarness({ steps: [{ output: { ...VALID_OUTPUT, takeaway: 'Fare \u0000' } }] });
    const result = await h.submit({ url: ARTICLE });
    expect(result.status).toBe(502);
    expect(result.json.error.code).toBe('llm_invalid_output');
    expect(h.db.calls).not.toContain('saveSummary');
    expect(attempts(h)).toEqual([
      [1, 'invalid_output', false],
      [2, 'invalid_output', false],
    ]);
  });

  test('a well-formed pair (an emoji) is valid', async () => {
    const h = createHarness({
      steps: [{ output: { ...VALID_OUTPUT, takeaway: 'The wall 😀 holds.' } }],
    });
    const result = await h.submit({ url: ARTICLE });
    expect(result.status).toBe(201);
  });
});

/** A request whose body sends `{"url":` and then never finishes. */
function hangingRequest(headers: Record<string, string> = {}) {
  const cancelled = { reason: undefined as unknown, called: false };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"url":'));
    },
    cancel(reason) {
      cancelled.called = true;
      cancelled.reason = reason;
    },
  });
  const request = new Request(`${APP}/api/summarize`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-vercel-forwarded-for': '203.0.113.7',
      ...headers,
    },
    body,
    duplex: 'half',
  } as RequestInit);
  return { request, cancelled };
}

describe("Criterion 3: the body reader ends with the door's deadline", () => {
  test("a body that never finishes: the early deadline's failure, the stream cancelled", async () => {
    const h = createHarness();
    h.deps.budgets = { doorLookupLimits: 50 };
    const { request, cancelled } = hangingRequest();
    const response = await handleSummarize(request, h.deps);
    const json = await response.json();
    expect(response.status).toBe(503);
    expect(json.error.code).toBe('service_unavailable');
    expect(response.headers.get('retry-after')).toBe('30');
    expect(cancelled.called).toBe(true);
    // Nothing was looked up, charged or called.
    expect(h.db.calls).toEqual([]);
    expect(h.provider.requests).toEqual([]);
    expect(log(h)).toMatchObject({ outcome_code: 'service_unavailable', status: 503 });
    expect(terminal(h)).toHaveLength(1);
    expect(attempts(h)).toEqual([]);
  });

  test('a body that finishes in time is read as before', async () => {
    const h = createHarness();
    h.deps.budgets = { doorLookupLimits: 1_000 };
    const result = await h.submit({ url: ARTICLE });
    expect(result.status).toBe(201);
  });
});

describe('Criterion 4: the client address', () => {
  /** A request with exactly these headers, for the given environment. */
  async function submitWith(
    environment: 'production' | 'preview' | 'development',
    headers: Record<string, string>,
  ) {
    const h = createHarness();
    h.deps.environment = environment;
    const request = new Request(`${APP}/api/summarize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ url: ARTICLE }),
    });
    const response = await handleSummarize(request, h.deps);
    return { h, response, json: await response.json() };
  }

  test.each(['production', 'preview'] as const)(
    "on a deployed build (%s) without the platform's header: refused as the limits' failure, nothing charged",
    async (environment) => {
      const { h, response, json } = await submitWith(environment, {
        'x-forwarded-for': '198.51.100.1',
      });
      expect(response.status).toBe(503);
      expect(json.error.code).toBe('service_unavailable');
      expect(h.db.calls).not.toContain('preflight');
      expect(h.db.calls).not.toContain('reserveAttempt');
      expect(h.db.counter('day')).toBe(0);
      expect(h.fetches).toEqual([]);
      expect(h.provider.requests).toEqual([]);
    },
  );

  test("on a deployed build, a client-sent X-Forwarded-For changes nothing: the platform's header is the key", async () => {
    const one = await submitWith('production', {
      'x-vercel-forwarded-for': '203.0.113.7',
      'x-forwarded-for': '192.0.2.10',
    });
    const two = await submitWith('production', {
      'x-vercel-forwarded-for': '203.0.113.7',
      'x-forwarded-for': '192.0.2.11',
    });
    expect(one.response.status).toBe(201);
    expect(two.response.status).toBe(201);
    const key = `ip:${hashNetwork('203.0.113.7', IP_SECRET)}`;
    expect(one.h.db.counter(key)).toBe(1);
    expect(two.h.db.counter(key)).toBe(1);
    expect(one.h.db.counter(`ip:${hashNetwork('192.0.2.10', IP_SECRET)}`)).toBe(0);
  });

  test('on a local run, the first X-Forwarded-For entry is still the fallback', async () => {
    const { h, response } = await submitWith('development', {
      'x-forwarded-for': '198.51.100.1, 10.0.0.1',
    });
    expect(response.status).toBe(201);
    expect(h.db.counter(`ip:${hashNetwork('198.51.100.1', IP_SECRET)}`)).toBe(1);
  });
});

describe("Issue #28 review: a body whose reads are always ready still ends at the door's deadline", () => {
  test('a stream that enqueues empty chunks forever: the deadline ends it and the stream is cancelled', async () => {
    const h = createHarness();
    h.deps.budgets = { doorLookupLimits: 50 };
    let cancelled = false;
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        // Every read is ready at once; the size never passes the cap.
        controller.enqueue(sent ? new Uint8Array(0) : new TextEncoder().encode('{"url":'));
        sent = true;
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request(`${APP}/api/summarize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.7' },
      body,
      duplex: 'half',
    } as RequestInit);
    const response = await handleSummarize(request, h.deps);
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe('service_unavailable');
    expect(cancelled).toBe(true);
    expect(h.db.calls).toEqual([]);
    expect(h.provider.requests).toEqual([]);
  }, 5_000);
});
