import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { hashNetwork } from '../summarize/ip';
import { APP, IP_SECRET } from '../summarize/testing/harness';
import { handleFollowUp } from './handler';
import { ANSWERED, createFollowUpHarness } from './testing/harness';

/**
 * Issue #28 on the follow-up route: criterion 2, text the database or the page cannot hold in an
 * answer; 3, the body reader's deadline; 4, the client address.
 */

const Q = 'Who approved the sea wall?';

type Harness = ReturnType<typeof createFollowUpHarness>;

const log = (h: Harness, i = -1) => JSON.parse(h.logs.at(i)!);
const terminal = (h: Harness) => h.events.filter((e) => e.event.startsWith('followup_request_'));
const attempts = (h: Harness) =>
  h.events
    .filter((e) => e.event.startsWith('gemini_followup_'))
    .map((e) => [e.properties.attempt, e.properties.error_kind ?? 'success']);

describe('Criterion 2: a NUL or an unpaired surrogate in the answer is invalid output', () => {
  test.each([
    ['a NUL', 'The harbour authority.\u0000'],
    ['a lone high surrogate', 'The harbour \uD83D authority.'],
    ['a lone low surrogate', 'The harbour \uDE00 authority.'],
  ])('%s: counted as an attempt and retried by the rule', async (_name, answer) => {
    const h = createFollowUpHarness({
      steps: [{ output: { ...ANSWERED, answer } }, { output: ANSWERED }],
    });
    const summaryId = await h.seed();
    const result = await h.ask({ summaryId, question: Q });
    expect(result.status).toBe(200);
    expect(result.json.answer.text).toBe(ANSWERED.answer);
    expect(h.provider.requests).toHaveLength(2);
    expect(log(h)).toMatchObject({ outcome_code: 'answered', attempts: 2 });
    expect(attempts(h)).toEqual([
      [1, 'invalid_output'],
      [2, 'success'],
    ]);
  });

  test('twice in a row: llm_invalid_output', async () => {
    const h = createFollowUpHarness({ steps: [{ output: { ...ANSWERED, answer: 'A\u0000' } }] });
    const summaryId = await h.seed();
    const result = await h.ask({ summaryId, question: Q });
    expect(result.status).toBe(502);
    expect(result.json.error.code).toBe('llm_invalid_output');
    expect(terminal(h)).toHaveLength(1);
    expect(attempts(h)).toEqual([
      [1, 'invalid_output'],
      [2, 'invalid_output'],
    ]);
  });
});

describe("Criterion 3: the body reader ends with the door's deadline", () => {
  test("a body that never finishes: the early deadline's failure, the stream cancelled", async () => {
    const h = createFollowUpHarness();
    h.deps.budgets = { doorLimitsLoad: 50 };
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"summaryId":'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request(`${APP}/api/follow-up`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.7' },
      body,
      duplex: 'half',
    } as RequestInit);
    const response = await handleFollowUp(request, h.deps);
    const json = await response.json();
    expect(response.status).toBe(503);
    expect(json.error.code).toBe('service_unavailable');
    expect(response.headers.get('retry-after')).toBe('30');
    expect(cancelled).toBe(true);
    expect(h.db.calls).toEqual([]);
    expect(h.provider.requests).toEqual([]);
    expect(log(h)).toMatchObject({ outcome_code: 'service_unavailable', status: 503 });
    expect(terminal(h)).toHaveLength(1);
    expect(attempts(h)).toEqual([]);
  });
});

describe('Criterion 4: the client address', () => {
  async function askWith(
    environment: 'production' | 'preview' | 'development',
    headers: Record<string, string>,
  ) {
    const h = createFollowUpHarness();
    const summaryId = await h.seed();
    h.deps.environment = environment;
    const request = new Request(`${APP}/api/follow-up`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ summaryId, question: Q }),
    });
    const response = await handleFollowUp(request, h.deps);
    return { h, response, json: await response.json() };
  }

  test.each(['production', 'preview'] as const)(
    "on a deployed build (%s) without the platform's header: refused as the limits' failure, nothing charged",
    async (environment) => {
      const { h, response, json } = await askWith(environment, {
        'x-forwarded-for': '198.51.100.1',
      });
      expect(response.status).toBe(503);
      expect(json.error.code).toBe('service_unavailable');
      expect(h.db.calls).not.toContain('preflightQuestion');
      expect(h.db.calls).not.toContain('reserveQuestion');
      expect(h.db.counter('day')).toBe(0);
      expect(h.db.counter('day:ask')).toBe(0);
      expect(h.provider.requests).toEqual([]);
    },
  );

  test('on a deployed build, a client-sent X-Forwarded-For changes nothing', async () => {
    const one = await askWith('production', {
      'x-vercel-forwarded-for': '203.0.113.7',
      'x-forwarded-for': '192.0.2.10',
    });
    expect(one.response.status).toBe(200);
    expect(one.h.db.counter(`ask:${hashNetwork('203.0.113.7', IP_SECRET)}`)).toBe(1);
    expect(one.h.db.counter(`ask:${hashNetwork('192.0.2.10', IP_SECRET)}`)).toBe(0);
  });

  test('on a local run, the first X-Forwarded-For entry is still the fallback', async () => {
    const { h, response } = await askWith('development', { 'x-forwarded-for': '198.51.100.1' });
    expect(response.status).toBe(200);
    expect(h.db.counter(`ask:${hashNetwork('198.51.100.1', IP_SECRET)}`)).toBe(1);
  });
});

describe("Issue #28 review: a body whose reads are always ready still ends at the door's deadline", () => {
  test('a stream that enqueues empty chunks forever: the deadline ends it and the stream is cancelled', async () => {
    const h = createFollowUpHarness();
    h.deps.budgets = { doorLimitsLoad: 50 };
    let cancelled = false;
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        // Every read is ready at once; the size never passes the cap.
        controller.enqueue(sent ? new Uint8Array(0) : new TextEncoder().encode('{"summaryId":'));
        sent = true;
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request(`${APP}/api/follow-up`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.7' },
      body,
      duplex: 'half',
    } as RequestInit);
    const response = await handleFollowUp(request, h.deps);
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe('service_unavailable');
    expect(cancelled).toBe(true);
    expect(h.db.calls).toEqual([]);
    expect(h.provider.requests).toEqual([]);
  }, 5_000);
});
