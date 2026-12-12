import { describe, expect, test, vi } from 'vitest';
import {
  sentenceFor,
  shortLink,
  steerCharacters,
  submitSummary,
  withinSteerLimit,
  withScheme,
} from './submit';

const row = {
  id: '00000000-0000-4000-8000-000000000001',
  url: 'https://news.example.com/a',
  steer: '',
  title: 'T',
  language: 'en',
  takeaway: 't',
  key_points: ['a', 'b', 'c'],
  truncated: false,
  created_at: '2026-12-12T17:02:36.777384+00:00',
};

const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const signal = () => new AbortController().signal;

describe('The request the page sends', () => {
  test('one POST of JSON { url } to /api/summarize, with the signal', async () => {
    const fetchImpl = answer(201, { summary: row, cached: false, requestId: 'r' });
    const s = signal();
    await submitSummary({ url: 'https://news.example.com/a', steer: '' }, s, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith('/api/summarize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"url":"https://news.example.com/a"}',
      signal: s,
    });
  });

  test('a steer is sent as typed beside the link; an empty one is not sent', async () => {
    const fetchImpl = answer(201, { summary: row, cached: false, requestId: 'r' });
    await submitSummary(
      { url: 'https://a.example/b', steer: ' For a beginner ' },
      signal(),
      fetchImpl,
    );
    await submitSummary({ url: 'https://a.example/b', steer: '' }, signal(), fetchImpl);
    const bodies = vi.mocked(fetchImpl).mock.calls.map((c) => (c[1] as RequestInit).body);
    expect(bodies).toEqual([
      '{"url":"https://a.example/b","steer":" For a beginner "}',
      '{"url":"https://a.example/b"}',
    ]);
  });

  test('counted after NFC, as the server counts: a decomposed é is one character', () => {
    // 90 letters and five decomposed é: 100 code points as typed, 95 after NFC.
    const steer = 'a'.repeat(90) + 'e\u0301'.repeat(5);
    expect([...steer]).toHaveLength(100);
    expect(steerCharacters(steer)).toBe(95);
  });

  test('the steer field keeps at most 120 characters, counted in code points, not UTF-16 units', () => {
    expect(withinSteerLimit('😀'.repeat(120), 120)).toBe('😀'.repeat(120));
    expect(withinSteerLimit('😀'.repeat(121), 120)).toBe('😀'.repeat(120));
    expect(withinSteerLimit('a'.repeat(121), 120)).toBe('a'.repeat(120));
    // 121 code points as typed but 120 after NFC: within the limit, kept whole.
    const decomposed = 'a'.repeat(119) + 'e\u0301';
    expect(withinSteerLimit(decomposed, 120)).toBe(decomposed);
  });

  test('characters are counted as the server counts them: an emoji is one', async () => {
    expect(steerCharacters('😀'.repeat(3))).toBe(3);
    expect(steerCharacters('abc')).toBe(3);
  });

  test('a link without a scheme gets https:// in front; a mistyped scheme is left alone', () => {
    expect(withScheme('  paulgraham.com/greatwork.html ')).toBe(
      'https://paulgraham.com/greatwork.html',
    );
    expect(withScheme('http://example.com/a')).toBe('http://example.com/a');
    expect(withScheme('HTTPS://example.com')).toBe('HTTPS://example.com');
    expect(withScheme('htp://example.com')).toBe('htp://example.com');
  });

  test('anything that starts like a scheme is left as typed; a host and a port are not a scheme (round 1, F6)', () => {
    expect(withScheme('https:/example.com/article')).toBe('https:/example.com/article');
    expect(withScheme('https:example.com')).toBe('https:example.com');
    expect(withScheme('mailto:someone@example.com')).toBe('mailto:someone@example.com');
    expect(withScheme('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(withScheme('example.com:8080/path')).toBe('https://example.com:8080/path');
    expect(withScheme('localhost:3000')).toBe('https://localhost:3000');
    expect(withScheme('example.com:443?q=1')).toBe('https://example.com:443?q=1');
    expect(withScheme('example.com:/path')).toBe('example.com:/path');
  });

  test('the short form of a link', () => {
    expect(shortLink('https://www.paulgraham.com/greatwork.html')).toBe(
      'paulgraham.com/greatwork.html',
    );
    expect(shortLink(`https://example.com/${'a'.repeat(80)}`)).toHaveLength(56);
  });
});

describe('What comes back', () => {
  test('201 is a new row, 200 is not', async () => {
    expect(
      await submitSummary(
        { url: 'u', steer: '' },
        signal(),
        answer(201, { summary: row, cached: false }),
      ),
    ).toEqual({ kind: 'success', created: true, summary: row, steerIgnored: false });
    expect(
      await submitSummary(
        { url: 'u', steer: '' },
        signal(),
        answer(200, { summary: row, cached: true }),
      ),
    ).toEqual({ kind: 'success', created: false, summary: row, steerIgnored: false });
  });

  test('invalid_url is a refusal about the field', async () => {
    const body = { error: { code: 'invalid_url', message: 'x', requestId: 'r' } };
    expect(await submitSummary({ url: 'u', steer: '' }, signal(), answer(400, body))).toEqual({
      kind: 'failure',
      code: 'invalid_url',
      message: "That doesn't look like a link to a web page. Check it and try again.",
      field: 'url',
    });
  });

  test('invalid_steer and steer_limit_reached are refusals about the steer field', async () => {
    for (const [status, code, message] of [
      [400, 'invalid_steer', "That steer can't be used: up to 120 characters, one line, no links."],
      [
        409,
        'steer_limit_reached',
        'This link already has five steered summaries. Summarize it without a steer, or read the existing ones.',
      ],
    ] as const) {
      const body = { error: { code, message: 'x', requestId: 'r' } };
      expect(await submitSummary({ url: 'u', steer: 's' }, signal(), answer(status, body))).toEqual(
        { kind: 'failure', code, message, field: 'steer' },
      );
    }
  });

  test('steerIgnored in the response is passed on; anything but true is false', async () => {
    const ignored = answer(201, { summary: row, cached: false, steerIgnored: true });
    expect(await submitSummary({ url: 'u', steer: 's' }, signal(), ignored)).toEqual({
      kind: 'success',
      created: true,
      summary: row,
      steerIgnored: true,
    });
    const odd = answer(200, { summary: row, cached: false, steerIgnored: 'yes' });
    expect(await submitSummary({ url: 'u', steer: 's' }, signal(), odd)).toMatchObject({
      steerIgnored: false,
    });
  });

  test('N is worked out from retryAfterSeconds', async () => {
    const limited = {
      error: { code: 'rate_limited', message: 'x', requestId: 'r', retryAfterSeconds: 61 },
    };
    expect(
      await submitSummary({ url: 'u', steer: '' }, signal(), answer(429, limited)),
    ).toMatchObject({
      message: 'You can summarize 10 links an hour. Try again in 2 minutes.',
      field: null,
    });
    expect(
      sentenceFor({ code: 'rate_limited', message: '', requestId: 'r', retryAfterSeconds: 5 }),
    ).toBe('You can summarize 10 links an hour. Try again in 1 minute.');
    expect(
      sentenceFor({
        code: 'daily_cap_reached',
        message: '',
        requestId: 'r',
        retryAfterSeconds: 3_600,
      }),
    ).toBe(
      'No more summaries can be made today. More in 1 hour (midnight Pacific time). You can still read the list.',
    );
    expect(
      sentenceFor({
        code: 'llm_quota_exhausted',
        message: '',
        requestId: 'r',
        retryAfterSeconds: 7_201,
      }),
    ).toBe(
      'No more summaries can be made today. More in 3 hours (midnight Pacific time). You can still read the list.',
    );
  });

  test('an unknown code, a code with no sentence, or a body that is not JSON: "Something went wrong."', async () => {
    const wrong = 'Something went wrong. Try again.';
    expect(
      await submitSummary(
        { url: 'u', steer: '' },
        signal(),
        answer(500, { error: { code: 'nope' } }),
      ),
    ).toMatchObject({ message: wrong });
    expect(
      await submitSummary(
        { url: 'u', steer: '' },
        signal(),
        answer(403, { error: { code: 'forbidden_origin', message: '' } }),
      ),
    ).toMatchObject({ message: wrong });
    const html = vi.fn(
      async () => new Response('<html>504</html>', { status: 504 }),
    ) as unknown as typeof fetch;
    expect(await submitSummary({ url: 'u', steer: '' }, signal(), html)).toMatchObject({
      kind: 'failure',
      message: wrong,
    });
  });

  test('a fetch that fails is no connection; one the page aborted is a give-up', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await submitSummary({ url: 'u', steer: '' }, signal(), offline)).toEqual({
      kind: 'offline',
    });
    const controller = new AbortController();
    controller.abort();
    const aborted = vi.fn(async () => {
      throw new DOMException('aborted', 'AbortError');
    }) as unknown as typeof fetch;
    expect(await submitSummary({ url: 'u', steer: '' }, controller.signal, aborted)).toEqual({
      kind: 'aborted',
    });
  });
});

describe('Issue #8: the event before the POST, and the ids in its body (spec 10.1, 10.3)', () => {
  const BROWSER = '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d';
  const SESSION = '019b1f2e-4444-7a5b-8c6d-7e8f9a0b1c2d';

  function analytics(ids: ReturnType<typeof import('../analytics/browser').browserAnalytics.ids>) {
    const order: string[] = [];
    return {
      order,
      capture: vi.fn((name: string) => void order.push(`event:${name}`)),
      ids: () => ids,
    };
  }

  test('summary_submitted with has_steer, immediately before the POST, which carries the ids', async () => {
    const a = analytics({ distinctId: BROWSER, sessionId: SESSION, isProof: true });
    const fetchImpl = vi.fn(async () => {
      a.order.push('POST');
      return new Response(JSON.stringify({ summary: row, cached: false, requestId: 'r' }), {
        status: 201,
      });
    }) as unknown as typeof fetch;
    await submitSummary(
      { url: 'https://a.example/b', steer: 'For a beginner' },
      signal(),
      fetchImpl,
      a,
    );
    expect(a.order).toEqual(['event:summary_submitted', 'POST']);
    expect(a.capture).toHaveBeenCalledWith('summary_submitted', { has_steer: true });
    expect(JSON.parse(String(vi.mocked(fetchImpl).mock.calls[0][1]!.body))).toEqual({
      url: 'https://a.example/b',
      steer: 'For a beginner',
      distinctId: BROWSER,
      sessionId: SESSION,
      isProof: true,
    });
  });

  test('no steer: has_steer false; no ids before the script loaded: the body has none', async () => {
    const a = analytics({});
    const fetchImpl = answer(201, { summary: row, cached: false, requestId: 'r' });
    await submitSummary({ url: 'https://a.example/b', steer: '' }, signal(), fetchImpl, a);
    expect(a.capture).toHaveBeenCalledWith('summary_submitted', { has_steer: false });
    expect(vi.mocked(fetchImpl).mock.calls[0][1]!.body).toBe('{"url":"https://a.example/b"}');
  });
});
