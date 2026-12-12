import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * Issue #8, criterion 6, through the real follow-up route: delivery is registered in `after()` at the top of
 * the handler, so PostHog being unreachable cannot change or delay the response; with no token
 * set nothing is sent. The server configuration is left out here, so every request answers
 * `service_unavailable` without touching the database: what is compared is the response.
 * The summary route has the same test beside it.
 */

vi.mock('server-only', () => ({}));
const scheduled: (() => unknown)[] = [];
vi.mock('next/server', () => ({ after: (task: () => unknown) => scheduled.push(task) }));

const { POST } = await import('./route');

const BROWSER = '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d';

function submit() {
  return POST(
    new Request('https://summaries.example/api/follow-up', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.7' },
      body: JSON.stringify({
        summaryId: '00000000-0000-4000-8000-000000000001',
        question: 'Who approved it?',
        distinctId: BROWSER,
      }),
    }),
  );
}

async function snapshot(response: Response) {
  const json = await response.json();
  delete json.error.requestId;
  return { status: response.status, json, retryAfter: response.headers.get('retry-after') };
}

const fetchCalls: string[] = [];
beforeEach(() => {
  scheduled.length = 0;
  fetchCalls.length = 0;
  for (const name of [
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SECRET_KEY',
    'IP_HASH_SECRET',
    'DAILY_REQUEST_CAP',
    'GEMINI_API_KEY',
  ]) {
    vi.stubEnv(name, '');
  }
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', 'https://eu.i.posthog.com');
  vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'preview');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Criterion 6: PostHog never changes or delays a response', () => {
  test('after() is registered on the request, and runs nothing before the response', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        fetchCalls.push(url);
        return new Response('{}');
      }),
    );
    const response = await submit();
    expect(response.status).toBe(503);
    expect(scheduled).toHaveLength(1);
    expect(fetchCalls).toEqual([]);
    await scheduled[0]();
    expect(fetchCalls.length).toBeGreaterThan(0);
    expect(new URL(fetchCalls[0]).host).toBe('eu.i.posthog.com');
  });

  test('PostHog unreachable: the same response, and delivery ends within the shutdown bound', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', '');
    const quiet = await snapshot(await submit());

    vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_test');
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetchCalls.push(url);
        return new Promise<never>(() => {});
      }),
    );
    scheduled.length = 0;
    const started = performance.now();
    const response = await submit();
    const answered = performance.now() - started;
    expect(await snapshot(response)).toEqual(quiet);
    // The response does not wait for PostHog at all.
    expect(answered).toBeLessThan(500);

    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const deliveryStarted = performance.now();
    await scheduled[0]();
    expect(performance.now() - deliveryStarted).toBeLessThan(3_000 + 400);
    expect(fetchCalls.length).toBeGreaterThan(0);
    expect(log.mock.calls.map((c) => JSON.parse(String(c[0])))).toContainEqual(
      expect.objectContaining({ posthog_delivery: 'failed' }),
    );
    log.mockRestore();
  }, 10_000);

  test('with no token set nothing is sent', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', '');
    const fetch = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    await submit();
    for (const task of scheduled) await task();
    expect(fetch).not.toHaveBeenCalled();
  });
});
