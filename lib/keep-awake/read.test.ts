import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { readOneRow } from './read';

const URL_ = 'https://project.supabase.co';
const KEY = 'sb_publishable_test';

function fakeFetch(status: number, body: unknown) {
  return vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  );
}

describe('The keep-awake read', () => {
  test('is one GET through the Data API: one row of summaries, with the publishable key', async () => {
    const fetch = fakeFetch(200, [{ id: '00000000-0000-4000-8000-000000000000' }]);
    await readOneRow({ url: URL_, publishableKey: KEY, fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [input, init] = fetch.mock.calls[0];
    const target = new URL(String(input instanceof Request ? input.url : input));
    expect(target.origin).toBe(URL_);
    expect(target.pathname).toBe('/rest/v1/summaries');
    expect(target.searchParams.get('select')).toBe('id');
    expect(target.searchParams.get('limit')).toBe('1');
    expect((init?.method ?? 'GET').toUpperCase()).toBe('GET');
    expect(new Headers(init?.headers).get('apikey')).toBe(KEY);
  });

  test('an empty table is still a successful read', async () => {
    await expect(
      readOneRow({ url: URL_, publishableKey: KEY, fetch: fakeFetch(200, []) }),
    ).resolves.toBeUndefined();
  });

  test('an error from the Data API is thrown, after that one request', async () => {
    const fetch = fakeFetch(503, { message: 'unavailable' });
    await expect(readOneRow({ url: URL_, publishableKey: KEY, fetch })).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
