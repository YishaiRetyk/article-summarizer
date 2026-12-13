import { createHmac } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { clientNetwork, hashNetwork } from './ip';

const network = (
  headers: Record<string, string>,
  environment: 'production' | 'preview' | 'development' = 'development',
) => clientNetwork(new Headers(headers), environment);

describe('The IP of spec 6.8', () => {
  test('x-vercel-forwarded-for first, else the first x-forwarded-for entry', () => {
    expect(
      network({ 'x-vercel-forwarded-for': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' }),
    ).toBe('203.0.113.7');
    expect(network({ 'x-forwarded-for': ' 198.51.100.1 , 10.0.0.1' })).toBe('198.51.100.1');
  });

  test('IPv6 is grouped by /64', () => {
    const a = network({ 'x-vercel-forwarded-for': '2001:db8:1:2::1' });
    const b = network({ 'x-vercel-forwarded-for': '2001:0DB8:0001:0002:ffff:1:2:3' });
    expect(a).toBe('2001:db8:1:2::/64');
    expect(b).toBe(a);
    expect(network({ 'x-vercel-forwarded-for': '2001:db8:1:3::1' })).not.toBe(a);
    expect(network({ 'x-vercel-forwarded-for': '::1' })).toBe('0:0:0:0::/64');
  });

  test('an IPv4 address written as IPv6 is that IPv4 address', () => {
    expect(network({ 'x-vercel-forwarded-for': '::ffff:203.0.113.7' })).toBe('203.0.113.7');
  });

  test('no header, or an unparseable value, gives null: the route fails closed', () => {
    expect(network({})).toBeNull();
    for (const value of ['', 'unknown', '203.0.113', '203.0.113.7:443', '[2001:db8::1]']) {
      expect(network({ 'x-vercel-forwarded-for': value })).toBeNull();
    }
  });

  test('only an HMAC-SHA-256 of it under the secret is kept', () => {
    const hash = hashNetwork('203.0.113.7', 'secret');
    expect(hash).toBe(createHmac('sha256', 'secret').update('203.0.113.7').digest('hex'));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashNetwork('203.0.113.7', 'other')).not.toBe(hash);
  });

  describe('issue #28: on a deployed build only the platform header counts', () => {
    test.each(['production', 'preview'] as const)('%s: X-Forwarded-For alone gives null', (env) => {
      expect(network({ 'x-forwarded-for': '198.51.100.1' }, env)).toBeNull();
      expect(network({}, env)).toBeNull();
    });

    test.each(['production', 'preview'] as const)(
      '%s: the platform header decides, whatever X-Forwarded-For says',
      (env) => {
        expect(
          network(
            { 'x-vercel-forwarded-for': '203.0.113.7', 'x-forwarded-for': '192.0.2.10' },
            env,
          ),
        ).toBe('203.0.113.7');
        // An unparseable platform header is not replaced by the fallback.
        expect(
          network({ 'x-vercel-forwarded-for': 'unknown', 'x-forwarded-for': '192.0.2.10' }, env),
        ).toBeNull();
      },
    );
  });
});
