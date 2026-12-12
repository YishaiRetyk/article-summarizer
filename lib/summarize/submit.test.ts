import { describe, expect, test, vi } from 'vitest';
import { sentenceFor, shortLink, submitSummary, withScheme } from './submit';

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
    await submitSummary('https://news.example.com/a', s, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith('/api/summarize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"url":"https://news.example.com/a"}',
      signal: s,
    });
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
      await submitSummary('u', signal(), answer(201, { summary: row, cached: false })),
    ).toEqual({ kind: 'success', created: true, summary: row });
    expect(await submitSummary('u', signal(), answer(200, { summary: row, cached: true }))).toEqual(
      { kind: 'success', created: false, summary: row },
    );
  });

  test('invalid_url is a refusal about the field', async () => {
    const body = { error: { code: 'invalid_url', message: 'x', requestId: 'r' } };
    expect(await submitSummary('u', signal(), answer(400, body))).toEqual({
      kind: 'failure',
      code: 'invalid_url',
      message: "That doesn't look like a link to a web page. Check it and try again.",
      field: true,
    });
  });

  test('N is worked out from retryAfterSeconds', async () => {
    const limited = {
      error: { code: 'rate_limited', message: 'x', requestId: 'r', retryAfterSeconds: 61 },
    };
    expect(await submitSummary('u', signal(), answer(429, limited))).toMatchObject({
      message: 'You can summarize 10 links an hour. Try again in 2 minutes.',
      field: false,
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
      await submitSummary('u', signal(), answer(500, { error: { code: 'nope' } })),
    ).toMatchObject({ message: wrong });
    expect(
      await submitSummary(
        'u',
        signal(),
        answer(403, { error: { code: 'forbidden_origin', message: '' } }),
      ),
    ).toMatchObject({ message: wrong });
    const html = vi.fn(
      async () => new Response('<html>504</html>', { status: 504 }),
    ) as unknown as typeof fetch;
    expect(await submitSummary('u', signal(), html)).toMatchObject({
      kind: 'failure',
      message: wrong,
    });
  });

  test('a fetch that fails is no connection; one the page aborted is a give-up', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await submitSummary('u', signal(), offline)).toEqual({ kind: 'offline' });
    const controller = new AbortController();
    controller.abort();
    const aborted = vi.fn(async () => {
      throw new DOMException('aborted', 'AbortError');
    }) as unknown as typeof fetch;
    expect(await submitSummary('u', controller.signal, aborted)).toEqual({ kind: 'aborted' });
  });
});
