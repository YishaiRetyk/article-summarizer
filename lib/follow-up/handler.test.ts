import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ProviderError } from '../llm/provider';
import { hashNetwork } from '../summarize/ip';
import { createHarness, IP_SECRET, VALID_OUTPUT } from '../summarize/testing/harness';
import { ANSWERED, ARTICLE_URL, createFollowUpHarness, NOT_ANSWERED } from './testing/harness';

type Result = Awaited<ReturnType<ReturnType<typeof createFollowUpHarness>['ask']>>;

/** Asserts a failure: status, code, the exact sentence, the request id, Retry-After, no-store. */
function expectFailure(
  result: Result,
  status: number,
  code: string,
  sentence: string,
  retryAfter?: number,
) {
  expect(result.status).toBe(status);
  expect(result.json.error.code).toBe(code);
  expect(result.json.error.message).toBe(sentence);
  expect(result.json.error.requestId).toBe(result.response.headers.get('x-request-id'));
  expect(result.response.headers.get('cache-control')).toBe('no-store');
  expect(result.json).not.toHaveProperty('answer');
  if (retryAfter === undefined) {
    expect(result.response.headers.get('retry-after')).toBeNull();
  } else {
    expect(result.response.headers.get('retry-after')).toBe(String(retryAfter));
    expect(result.json.error.retryAfterSeconds).toBe(retryAfter);
  }
}

const Q = 'Who approved the sea wall?';
const MISSING_ID = '00000000-0000-4000-8000-000000009999';
const MALFORMED = "That question couldn't be sent.";
const BAD_QUESTION = 'Ask one question of up to 300 characters.';
const CAP = (n: string) =>
  `No more questions can be answered today. More in ${n} (midnight Pacific time).`;
const LLM = "That question couldn't be answered. Try again.";
const UNAVAILABLE = 'Questions are unavailable right now. Try again shortly.';
/** From 17:40 UTC (09:40 Pacific) to midnight Pacific: 14 h 20 min, so "15 hours". */
const UNTIL_MIDNIGHT = 14 * 3_600 + 20 * 60;

// Criterion 4: no question ever causes a fetch. The route has no fetch dependency at all, and the
// global fetch is a spy that every test of this file checks is never called.
let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no fetch in a question'));
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

describe('A question answered from the stored text (spec 7.1)', () => {
  test('200 with the answer, Cache-Control: no-store, and nothing saved', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    const result = await h.ask({ summaryId: id, question: Q });
    expect(result.status).toBe(200);
    expect(result.response.headers.get('cache-control')).toBe('no-store');
    expect(result.response.headers.get('x-request-id')).toBe(result.json.requestId);
    expect(result.json).toEqual({
      answer: { text: ANSWERED.answer, answered: true, language: 'en' },
      requestId: result.json.requestId,
    });
    // Steps 4 to 6 in order; nothing is saved.
    expect(h.db.calls).toEqual([
      'preflightQuestion',
      'loadSummaryUrl',
      'readArticleText',
      'reserveQuestion',
    ]);
    expect(h.db.rows).toHaveLength(1);
    expect(h.db.counter('day')).toBe(1);
    expect(h.db.counter('day:ask')).toBe(1);
    expect(h.provider.requests).toHaveLength(1);
  });

  test('the prompt holds the stored text and the normalized question (Appendix A.5)', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed(ARTICLE_URL, { truncated: true });
    await h.ask({ summaryId: id, question: '  Who   approved it?  ' });
    const [request] = h.provider.requests;
    expect(request.userMessage).toContain('Title: Sea wall approved\n');
    expect(request.userMessage).toContain('The harbour authority approved a new sea wall');
    expect(request.userMessage).toContain('only the first part of the article. \n\n<question>');
    expect(request.userMessage).toContain('<question>\nWho approved it?\n</question>');
  });

  test('not answered: 200, answered false, the model text discarded', async () => {
    const h = createFollowUpHarness({
      steps: [{ output: { ...NOT_ANSWERED, answer: 'It does not say, but probably the mayor.' } }],
    });
    const id = await h.seed();
    const result = await h.ask({ summaryId: id, question: 'Who wrote it?' });
    expect(result.status).toBe(200);
    expect(result.response.headers.get('cache-control')).toBe('no-store');
    expect(result.json.answer).toEqual({ text: '', answered: false, language: 'en' });
  });

  test('a Hebrew question gets its answer in Hebrew', async () => {
    const answer = { language: 'he', answered: true, answer: 'רשות הנמל אישרה אותה ביום שלישי.' };
    const h = createFollowUpHarness({ steps: [{ output: answer }] });
    const id = await h.seed();
    const result = await h.ask({ summaryId: id, question: 'מי אישר את החומה?' });
    expect(result.json.answer).toEqual({ text: answer.answer, answered: true, language: 'he' });
  });

  test('distinctId, sessionId and unknown fields are accepted and ignored', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    const result = await h.ask({ summaryId: id, question: Q, distinctId: 'x', sessionId: 'y' });
    expect(result.status).toBe(200);
  });
});

describe('Criterion 1: every failure of spec 7.3 the route can reach, with status, code and sentence', () => {
  describe('400 invalid_request: malformed', () => {
    test('a body that is not JSON, another content type, another method, a body over 4 KB', async () => {
      const h = createFollowUpHarness();
      const id = await h.seed();
      const results = [
        await h.ask(null, { raw: '{"summaryId":' }),
        await h.ask({ summaryId: id, question: Q }, { headers: { 'content-type': 'text/plain' } }),
        await h.ask(null, { method: 'GET' }),
        await h.ask({ summaryId: id, question: Q, pad: 'x'.repeat(4_100) }),
      ];
      for (const result of results) expectFailure(result, 400, 'invalid_request', MALFORMED);
      expect(h.db.calls).toEqual([]);
    });

    test('a missing or non-string question, a summaryId that is not a UUID', async () => {
      const h = createFollowUpHarness();
      const id = await h.seed();
      for (const body of [
        { summaryId: id },
        { summaryId: id, question: 7 },
        { question: Q },
        { summaryId: 'not-a-uuid', question: Q },
        { summaryId: 42, question: Q },
        [id, Q],
      ]) {
        expectFailure(await h.ask(body), 400, 'invalid_request', MALFORMED);
      }
      expect(h.db.calls).toEqual([]);
      expect(h.provider.requests).toEqual([]);
    });
  });

  test('400 invalid_question: empty, over 300 characters, or more than one line', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    for (const question of ['', '   ', 'a'.repeat(301), 'Who\nbuilt it?']) {
      expectFailure(
        await h.ask({ summaryId: id, question }),
        400,
        'invalid_question',
        BAD_QUESTION,
      );
    }
    expect(h.db.calls).toEqual([]);
    expect(h.provider.requests).toEqual([]);
  });

  test('403 forbidden_origin: another host, or Sec-Fetch-Site cross-site', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    const cases: Record<string, string>[] = [
      { origin: 'https://elsewhere.example' },
      { 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of cases) {
      expectFailure(
        await h.ask({ summaryId: id, question: Q }, { headers }),
        403,
        'forbidden_origin',
        '',
      );
    }
    expect(h.db.calls).toEqual([]);
  });

  test('451 region_unavailable, with no writes and no provider call (spec 15)', async () => {
    const h = createFollowUpHarness({
      regionalCheck: () => ({ code: 'region_unavailable' }),
    });
    const id = await h.seed();
    expectFailure(
      await h.ask({ summaryId: id, question: Q }),
      451,
      'region_unavailable',
      "Follow-up questions aren't available in your region.",
    );
    expect(h.db.calls).toEqual([]);
    expect(h.provider.requests).toEqual([]);
  });

  test('429 rate_limited: the twenty-first question from one IP in an hour', async () => {
    const h = createFollowUpHarness({ cap: 380, share: 150 });
    const id = await h.seed();
    for (let i = 1; i <= 20; i += 1) {
      expect((await h.ask({ summaryId: id, question: `${Q} ${i}` })).status, `question ${i}`).toBe(
        200,
      );
    }
    const result = await h.ask({ summaryId: id, question: `${Q} 21` });
    // 17:40 UTC: 20 minutes to the next hour.
    expectFailure(
      result,
      429,
      'rate_limited',
      'You can ask 20 questions an hour. Try again in 20 minutes.',
      20 * 60,
    );
    expect(h.provider.requests).toHaveLength(20);
    // Another IP may still ask.
    const other = await h.ask(
      { summaryId: id, question: Q },
      { headers: { 'x-vercel-forwarded-for': '198.51.100.9' } },
    );
    expect(other.status).toBe(200);
  });

  test('404 summary_not_found: the row is gone', async () => {
    const h = createFollowUpHarness();
    await h.seed();
    expectFailure(
      await h.ask({ summaryId: MISSING_ID, question: Q }),
      404,
      'summary_not_found',
      'This summary is no longer available.',
    );
    expect(h.provider.requests).toEqual([]);
    expect(h.db.counter('day')).toBe(0);
  });

  test('422 text_unavailable: the summary is there, its stored text is gone (criterion 4)', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    h.db.texts.delete(ARTICLE_URL);
    expectFailure(
      await h.ask({ summaryId: id, question: Q }),
      422,
      'text_unavailable',
      "Follow-ups aren't available for this summary.",
    );
    expect(h.provider.requests).toEqual([]);
    expect(h.db.counter('day')).toBe(0);
    expect(h.db.counter('day:ask')).toBe(0);
  });

  describe('503 share, cap or quota', () => {
    test('followup_cap_reached: the daily share is used up', async () => {
      const h = createFollowUpHarness({ cap: 20, share: 1 });
      const id = await h.seed();
      expect((await h.ask({ summaryId: id, question: Q })).status).toBe(200);
      expectFailure(
        await h.ask({ summaryId: id, question: Q }),
        503,
        'followup_cap_reached',
        CAP('15 hours'),
        UNTIL_MIDNIGHT,
      );
    });

    test('daily_cap_reached: the daily cap is used up', async () => {
      const h = createFollowUpHarness({ cap: 1, share: 8 });
      const id = await h.seed();
      expect((await h.ask({ summaryId: id, question: Q })).status).toBe(200);
      expectFailure(
        await h.ask({ summaryId: id, question: Q }),
        503,
        'daily_cap_reached',
        CAP('15 hours'),
        UNTIL_MIDNIGHT,
      );
    });

    test('daily_cap_reached at the reservation, when the cap fills between the read and it', async () => {
      const h = createFollowUpHarness({ cap: 1, share: 8 });
      const id = await h.seed();
      const preflight = h.db.store.preflightQuestion;
      h.db.store.preflightQuestion = async (...args) => {
        const result = await preflight(...args);
        // Another request takes the last unit after this one's read.
        await h.db.store.reserveAttempt(1, new AbortController().signal);
        return result;
      };
      expectFailure(
        await h.ask({ summaryId: id, question: Q }),
        503,
        'daily_cap_reached',
        CAP('15 hours'),
        UNTIL_MIDNIGHT,
      );
      expect(h.provider.requests).toEqual([]);
      expect(h.db.counter('day:ask')).toBe(0);
    });

    test('llm_quota_exhausted: the provider says the daily quota is gone; the day is closed', async () => {
      const h = createFollowUpHarness({
        cap: 20,
        steps: [{ fail: new ProviderError('daily_quota', 429) }],
      });
      const id = await h.seed();
      expectFailure(
        await h.ask({ summaryId: id, question: Q }),
        503,
        'llm_quota_exhausted',
        CAP('15 hours'),
        UNTIL_MIDNIGHT,
      );
      expect(h.provider.requests).toHaveLength(1);
      expect(h.db.counter('day')).toBe(20);
    });
  });

  test('503 llm_busy: a per-minute 429, never retried, with Retry-After: 60', async () => {
    const h = createFollowUpHarness({ steps: [{ fail: new ProviderError('rate_limited', 429) }] });
    const id = await h.seed();
    expectFailure(
      await h.ask({ summaryId: id, question: Q }),
      503,
      'llm_busy',
      'Answers are busy. Try again in a minute.',
      60,
    );
    expect(h.provider.requests).toHaveLength(1);
  });

  test('502 llm_invalid_output: invalid twice (one retry for invalid output)', async () => {
    const invalid = { output: { ...ANSWERED, answer: '' } };
    const h = createFollowUpHarness({ steps: [invalid, invalid, { output: ANSWERED }] });
    const id = await h.seed();
    expectFailure(await h.ask({ summaryId: id, question: Q }), 502, 'llm_invalid_output', LLM);
    expect(h.provider.requests).toHaveLength(2);
    // Every attempt reserved one unit of both.
    expect(h.db.counter('day')).toBe(2);
    expect(h.db.counter('day:ask')).toBe(2);
  });

  test('502 llm_failed: a 503 three times, retried after 1.5 s and 3 s', async () => {
    const h = createFollowUpHarness({ steps: [{ fail: new ProviderError('unavailable', 503) }] });
    const id = await h.seed();
    expectFailure(await h.ask({ summaryId: id, question: Q }), 502, 'llm_failed', LLM);
    expect(h.provider.requests).toHaveLength(3);
    expect(h.sleeps).toEqual([1_500, 3_000]);
  });

  test('502 llm_failed: a misconfigured provider, never retried', async () => {
    const h = createFollowUpHarness({ steps: [{ fail: new ProviderError('misconfigured', 401) }] });
    const id = await h.seed();
    expectFailure(await h.ask({ summaryId: id, question: Q }), 502, 'llm_failed', LLM);
    expect(h.provider.requests).toHaveLength(1);
  });

  test('504 llm_timeout: the attempt hangs past the LLM stage, never retried', async () => {
    const h = createFollowUpHarness({ steps: [{ hang: true }] });
    h.deps.budgets = { llm: 20 };
    const id = await h.seed();
    expectFailure(await h.ask({ summaryId: id, question: Q }), 504, 'llm_timeout', LLM);
    expect(h.provider.requests).toHaveLength(1);
  });

  describe('503 service_unavailable: fails closed', () => {
    test('a missing server configuration', async () => {
      const h = createFollowUpHarness({ backend: false });
      expectFailure(
        await h.ask({ summaryId: MISSING_ID, question: Q }),
        503,
        'service_unavailable',
        UNAVAILABLE,
        30,
      );
    });

    test('no parseable IP', async () => {
      const h = createFollowUpHarness();
      const id = await h.seed();
      const result = await h.ask(
        { summaryId: id, question: Q },
        { headers: { 'x-vercel-forwarded-for': 'not-an-ip' } },
      );
      expectFailure(result, 503, 'service_unavailable', UNAVAILABLE, 30);
      expect(h.db.calls).toEqual([]);
    });

    test.each([
      'preflightQuestion',
      'loadSummaryUrl',
      'readArticleText',
      'reserveQuestion',
    ] as const)('the limiter or the database down at %s', async (method) => {
      const h = createFollowUpHarness();
      const id = await h.seed();
      h.db.failures[method] = ['unavailable'];
      expectFailure(
        await h.ask({ summaryId: id, question: Q }),
        503,
        'service_unavailable',
        UNAVAILABLE,
        30,
      );
      expect(h.provider.requests).toEqual([]);
    });
  });

  test('500 internal_error: anything unforeseen', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    let calls = 0;
    const now = h.deps.now;
    h.deps.now = () => {
      calls += 1;
      if (calls === 3) throw new TypeError('boom');
      return now();
    };
    expectFailure(
      await h.ask({ summaryId: id, question: Q }),
      500,
      'internal_error',
      'Something went wrong. Try again.',
    );
  });
});

describe('The retry rule of spec 8.2, shared with the summary route', () => {
  test('a 503, then an answer: two attempts, each reserving one unit of both', async () => {
    const h = createFollowUpHarness({
      steps: [{ fail: new ProviderError('unavailable', 503) }, { output: ANSWERED }],
    });
    const id = await h.seed();
    expect((await h.ask({ summaryId: id, question: Q })).status).toBe(200);
    expect(h.provider.requests).toHaveLength(2);
    expect(h.sleeps).toEqual([1_500]);
    expect(h.db.counter('day')).toBe(2);
    expect(h.db.counter('day:ask')).toBe(2);
  });

  test('a retry after the 30 s LLM stage is over reserves nothing and answers llm_timeout', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    let calls = 0;
    const answers = [
      () => {
        h.advance(15_000);
        throw new ProviderError('unavailable', 503);
      },
      () => {
        h.advance(14_000);
        return { output: { ...ANSWERED, answer: '' } };
      },
      () => ({ output: ANSWERED }),
    ];
    h.deps.backend!.provider = {
      name: 'fake',
      model: 'fake-model',
      generate: async () => answers[calls++](),
    };
    expectFailure(await h.ask({ summaryId: id, question: Q }), 504, 'llm_timeout', LLM);
    // 15 s, a 1.5 s wait, 14 s: 30.5 s. The invalid output would earn a retry, but the stage is over.
    expect(calls).toBe(2);
    expect(h.sleeps).toEqual([1_500]);
    expect(h.db.counter('day')).toBe(2);
    expect(h.db.counter('day:ask')).toBe(2);
  });

  test('an invalid answer (an RTL code for an English question), then a valid one', async () => {
    const h = createFollowUpHarness({
      steps: [{ output: { ...ANSWERED, language: 'he' } }, { output: ANSWERED }],
    });
    const id = await h.seed();
    expect((await h.ask({ summaryId: id, question: Q })).json.answer.answered).toBe(true);
    expect(h.provider.requests).toHaveLength(2);
  });
});

describe('Criterion 3: the limits of spec 7.2', () => {
  test('the per-IP limit for questions is its own counter: summaries are not charged by questions', async () => {
    const h = createFollowUpHarness({ cap: 380, share: 150 });
    const id = await h.seed();
    await h.ask({ summaryId: id, question: Q });
    const hash = hashNetwork('203.0.113.7', IP_SECRET);
    expect(h.db.counter(`ask:${hash}`)).toBe(1);
    expect(h.db.counter(`ip:${hash}`)).toBe(0);
  });

  test('with the daily share used up a question is refused while a summary still succeeds', async () => {
    // Both routes over one database, as on a deployment: 8 questions inside a cap of 20.
    const summaries = createHarness({ cap: 20, steps: [{ output: VALID_OUTPUT }] });
    const h = createFollowUpHarness({ db: summaries.db, cap: 20, share: 8 });
    const created = await summaries.submit({ url: ARTICLE_URL });
    expect(created.status).toBe(201);
    const id = created.json.summary.id;

    for (let i = 1; i <= 8; i += 1) {
      expect((await h.ask({ summaryId: id, question: `${Q} ${i}` })).status).toBe(200);
    }
    const refused = await h.ask({ summaryId: id, question: Q });
    expect(refused.json.error.code).toBe('followup_cap_reached');
    expect(h.db.counter('day')).toBe(9);

    const summary = await summaries.submit({ url: 'https://news.example.com/another' });
    expect(summary.status).toBe(201);
    expect(h.db.counter('day')).toBe(10);
  });

  test('with production figures: the 151st question is refused while a summary still succeeds (spec 15)', async () => {
    const summaries = createHarness({ cap: 380 });
    const h = createFollowUpHarness({ db: summaries.db, cap: 380, share: 150 });
    const id = await h.seed();
    for (let i = 0; i < 150; i += 1) {
      // 20 questions an hour per IP, so the 150 come from eight addresses.
      const ip = `198.51.100.${Math.floor(i / 20) + 1}`;
      const result = await h.ask(
        { summaryId: id, question: `${Q} ${i}` },
        { headers: { 'x-vercel-forwarded-for': ip } },
      );
      expect(result.status, `question ${i + 1}`).toBe(200);
    }
    const refused = await h.ask(
      { summaryId: id, question: Q },
      { headers: { 'x-vercel-forwarded-for': '198.51.100.99' } },
    );
    expect(refused.json.error.code).toBe('followup_cap_reached');
    expect(h.db.counter('day')).toBe(150);
    expect((await summaries.submit({ url: 'https://news.example.com/another' })).status).toBe(201);
  });

  describe('a refused question charges neither daily counter', () => {
    test('refused by the share at the read', async () => {
      const h = createFollowUpHarness({ cap: 20, share: 1 });
      const id = await h.seed();
      await h.ask({ summaryId: id, question: Q });
      const before = [h.db.counter('day'), h.db.counter('day:ask')];
      expect((await h.ask({ summaryId: id, question: Q })).status).toBe(503);
      expect([h.db.counter('day'), h.db.counter('day:ask')]).toEqual(before);
    });

    test('refused by the cap at the read', async () => {
      const h = createFollowUpHarness({ cap: 1, share: 8 });
      const id = await h.seed();
      await h.ask({ summaryId: id, question: Q });
      expect((await h.ask({ summaryId: id, question: Q })).status).toBe(503);
      expect([h.db.counter('day'), h.db.counter('day:ask')]).toEqual([1, 1]);
    });

    test('refused by the cap at the reservation: the share is not charged either', async () => {
      const h = createFollowUpHarness({ cap: 3, share: 8 });
      const id = await h.seed();
      // The cap is 3; summaries took 2, this question's read sees 2, then another takes the last.
      for (let i = 0; i < 2; i += 1)
        await h.db.store.reserveAttempt(3, new AbortController().signal);
      const preflight = h.db.store.preflightQuestion;
      h.db.store.preflightQuestion = async (...args) => {
        const result = await preflight(...args);
        await h.db.store.reserveAttempt(3, new AbortController().signal);
        return result;
      };
      expect((await h.ask({ summaryId: id, question: Q })).json.error.code).toBe(
        'daily_cap_reached',
      );
      expect(h.db.counter('day')).toBe(3);
      expect(h.db.counter('day:ask')).toBe(0);
    });

    test('refused by the share at the reservation: the cap is not charged', async () => {
      const h = createFollowUpHarness({ cap: 20, share: 1 });
      const id = await h.seed();
      const preflight = h.db.store.preflightQuestion;
      h.db.store.preflightQuestion = async (...args) => {
        const result = await preflight(...args);
        await h.db.store.reserveQuestion(20, 1, new AbortController().signal);
        return result;
      };
      expect((await h.ask({ summaryId: id, question: Q })).json.error.code).toBe(
        'followup_cap_reached',
      );
      expect(h.db.counter('day')).toBe(1);
      expect(h.db.counter('day:ask')).toBe(1);
      expect(h.provider.requests).toEqual([]);
    });

    test('refused at the door, by region, by the IP limit, or for a missing summary or text', async () => {
      const h = createFollowUpHarness({ cap: 380, share: 150 });
      const id = await h.seed();
      for (let i = 0; i < 20; i += 1) await h.ask({ summaryId: id, question: `${Q} ${i}` });
      const before = [h.db.counter('day'), h.db.counter('day:ask')];
      await h.ask({ summaryId: id, question: Q }); // the 21st: rate_limited
      await h.ask({ summaryId: id, question: '' });
      const other = { headers: { 'x-vercel-forwarded-for': '198.51.100.7' } };
      await h.ask({ summaryId: MISSING_ID, question: Q }, other);
      h.db.texts.delete(ARTICLE_URL);
      await h.ask({ summaryId: id, question: Q }, other);
      expect([h.db.counter('day'), h.db.counter('day:ask')]).toEqual(before);
    });
  });
});

describe('Criterion 4: no question ever causes a fetch of the article page', () => {
  test('asking over a database the summary route shares: its fetch is never called', async () => {
    const summaries = createHarness();
    const created = await summaries.submit({ url: ARTICLE_URL });
    expect(summaries.fetches).toHaveLength(1);
    const h = createFollowUpHarness({ db: summaries.db });
    const id = created.json.summary.id;
    await h.ask({ summaryId: id, question: Q });
    summaries.db.texts.delete(ARTICLE_URL);
    expect((await h.ask({ summaryId: id, question: Q })).json.error.code).toBe('text_unavailable');
    // Still the one fetch the summary made; and the global fetch spy is checked after each test.
    expect(summaries.fetches).toHaveLength(1);
  });
});

describe('Criterion 5: nothing of the question, the answer or the summary id in any log line', () => {
  const QUESTION = 'SentinelQuestionWord about the wall?';
  const ANSWER = 'SentinelAnswerWord: the harbour authority.';
  const TEXT_WORD = 'SentinelArticleWord';
  const TITLE = 'SentinelTitleWord';
  const IP = '203.0.113.77';
  const LOG_FIELDS = [
    'route',
    'request_id',
    'outcome_code',
    'status',
    'provider',
    'model',
    'attempts',
    'truncated',
    'durations_ms',
  ];

  test.each([
    ['answered', [{ output: { ...ANSWERED, answer: ANSWER } }]],
    ['not answered', [{ output: { ...NOT_ANSWERED, answer: ANSWER } }]],
    ['invalid', [{ output: { ...ANSWERED, answer: `${ANSWER}${'x'.repeat(400)}` } }]],
    ['failed', [{ fail: new ProviderError('unavailable', 400) }]],
  ])('%s: no log line and no console output holds them', async (_name, steps) => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const h = createFollowUpHarness({ steps });
    const url = `${ARTICLE_URL}/sentinelpathsegment?q=sentinelqueryvalue`;
    const id = await h.seed(url, {
      title: TITLE,
      text: `${TEXT_WORD} ${'The wall was approved. '.repeat(30)}`,
    });
    const headers = { 'x-vercel-forwarded-for': IP };
    await h.ask({ summaryId: id, question: QUESTION }, { headers });
    await h.ask({ summaryId: MISSING_ID, question: QUESTION }, { headers });
    await h.ask({ summaryId: id, question: `${QUESTION}\nsecond line` }, { headers });

    const sentinels = [
      'SentinelQuestionWord',
      'SentinelAnswerWord',
      TEXT_WORD,
      TITLE,
      id,
      MISSING_ID,
      'sentinelpathsegment',
      'sentinelqueryvalue',
      IP,
      hashNetwork(IP, IP_SECRET),
      ...h.provider.requests.map((r) => r.userMessage),
    ];
    expect(h.logs).toHaveLength(3);
    const printed = consoleSpies.flatMap((spy) => spy.mock.calls.flat().map(String));
    for (const line of [...h.logs, ...printed]) {
      for (const sentinel of sentinels) {
        expect(line.toLowerCase()).not.toContain(sentinel.toLowerCase());
      }
    }
    for (const line of h.logs) expect(Object.keys(JSON.parse(line))).toEqual(LOG_FIELDS);
    consoleSpies.forEach((spy) => spy.mockRestore());
  });

  test('the log line says the outcome', async () => {
    const h = createFollowUpHarness();
    const id = await h.seed();
    await h.ask({ summaryId: id, question: Q });
    expect(JSON.parse(h.logs[0])).toMatchObject({
      route: 'follow-up',
      outcome_code: 'answered',
      status: 200,
      provider: 'fake',
      attempts: 1,
      truncated: false,
    });
  });
});
