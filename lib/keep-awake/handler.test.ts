import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { handleKeepAwake } from './handler';

const SECRET = 'a-cron-secret-of-some-length';

function request(authorization?: string): Request {
  const headers = new Headers();
  if (authorization !== undefined) headers.set('authorization', authorization);
  return new Request('https://example.test/api/keep-awake', { headers });
}

function reader(outcome: 'ok' | 'fails' = 'ok') {
  return vi.fn(async () => {
    if (outcome === 'fails') throw new Error('the Data API did not answer');
  });
}

describe('The keep-awake route (spec 9.9)', () => {
  test('without the secret it answers 401 and reads nothing', async () => {
    const read = reader();
    const response = await handleKeepAwake(request(), { cronSecret: SECRET, read });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(read).not.toHaveBeenCalled();
  });

  test.each([
    ['a wrong secret', `Bearer wrong-${SECRET}`],
    ['the secret without its Bearer prefix', SECRET],
    ['the secret with another scheme', `Basic ${SECRET}`],
    ['the secret twice', `Bearer ${SECRET}${SECRET}`],
    ['an empty Bearer', 'Bearer '],
  ])('with %s it answers 401 and reads nothing', async (_name, authorization) => {
    const read = reader();
    const response = await handleKeepAwake(request(authorization), { cronSecret: SECRET, read });
    expect(response.status).toBe(401);
    expect(read).not.toHaveBeenCalled();
  });

  test.each([
    ['unset', undefined],
    ['empty', ''],
    ['blank', '   '],
  ])('with CRON_SECRET %s it fails closed: 401 whatever is sent', async (_name, cronSecret) => {
    for (const authorization of [undefined, 'Bearer ', 'Bearer undefined', `Bearer ${SECRET}`]) {
      const read = reader();
      const response = await handleKeepAwake(request(authorization), { cronSecret, read });
      expect(response.status, String(authorization)).toBe(401);
      expect(read).not.toHaveBeenCalled();
    }
  });

  test('with the secret it does exactly one read and answers 200', async () => {
    const read = reader();
    const response = await handleKeepAwake(request(`Bearer ${SECRET}`), {
      cronSecret: SECRET,
      read,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(read).toHaveBeenCalledTimes(1);
  });

  test('with the secret and a failing read it answers 503 after one read, with no retry', async () => {
    const read = reader('fails');
    const response = await handleKeepAwake(request(`Bearer ${SECRET}`), {
      cronSecret: SECRET,
      read,
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'database_unavailable' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  test('no response is cached, and none carries the secret', async () => {
    for (const authorization of [undefined, `Bearer ${SECRET}`]) {
      const response = await handleKeepAwake(request(authorization), {
        cronSecret: SECRET,
        read: reader(),
      });
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).not.toContain(SECRET);
    }
  });
});
