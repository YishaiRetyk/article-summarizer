import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isPublicAddress } from './addresses';
import { createPinnedConnector, type Connector } from './connector';
import { createSafeFetch } from './safe-fetch';
import { PUBLIC_ADDRESSES, SPECIAL_PURPOSE } from './testing/special-purpose';
import { stubDns } from './testing/stub-dns';

// No network and no server. Names resolve through the stubbed DNS; a socket the guard asked for
// would be written down in `dialed`, and every test asserts what was.
const dns = stubDns();
const dialed: string[] = [];
const opensNothing: Connector = (options, callback) => {
  dialed.push(options.hostname);
  callback(new Error('this test opens no socket'), null);
};
beforeEach(() => void (dialed.length = 0));

describe('Criterion 3: safeFetch, with no network', () => {
  const safeFetch = createSafeFetch({ openSocket: opensNothing });
  const get = (url: string) =>
    safeFetch(url, { appUrl: 'https://app.example', signal: new AbortController().signal });
  const BLOCKED = { ok: false, kind: 'blocked_address' };

  // Loopback, the metadata address and others, in every spelling of an IP literal.
  test.each([
    ...['http://127.0.0.1/', 'https://127.0.0.1/', 'http://127.0.0.1./'], // dotted decimal
    ...['http://2130706433/', 'http://2852039166/', 'http://167772161/', 'http://0/'], // decimal
    ...['http://017700000001/', 'http://0177.0.0.01/'], // octal
    ...[
      'http://0x7f000001/',
      'http://0X7F000001/',
      'http://0x7f.0x0.0x0.0x1/',
      'http://0xa9fea9fe/',
    ],
    ...['http://127.1/', 'http://127.0.1/', 'http://0x7f.1/'], // short forms, mixed bases
    ...['http://%31%32%37%2e%30%2e%30%2e%31/', 'http://１２７.０.０.１/'], // encoded, full-width
    ...['http://[::1]/', 'http://[0:0:0:0:0:0:0:1]/', 'http://[::]/'], // bracketed IPv6
    'http://[0000:0000:0000:0000:0000:0000:0000:0001]/',
    ...['http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[::FFFF:A9FE:A9FE]/'], // mapped
    ...['http://[0:0:0:0:0:ffff:127.0.0.1]/', 'http://[::127.0.0.1]/', 'http://[64:ff9b::7f00:1]/'],
    ...['http://[2002:a00:1::1]/', 'http://[fd00:ec2::254]/', 'http://[fe80::1]/'],
    ...['http://93.184.216.34/', 'https://[2606:4700:4700::1111]/'], // public literals too
  ])('refuses the IP literal %s before any lookup', async (url) => {
    expect(await get(url)).toEqual(BLOCKED);
    expect(dialed).toEqual([]);
    expect(dns.queries).toEqual([]);
  });

  // Issue 15, item 8: the parser reads each of these as a name, not an address, until its
  // trailing dots are removed; as the first URL each is refused on its URL alone.
  test.each([
    ...['https://127.1../', 'https://0xa9.0xfe.0xa9.0xfe../', 'http://2130706433../'],
    ...[
      'http://127.0.0.1../',
      'http://127.0.0.1.../',
      'http://0x7f.1../',
      'http://017700000001../',
    ],
    ...['http://169.254.169.254../latest/meta-data/', 'http://0../', 'http://10.1../'],
    ...['http://%31%32%37.0.0.1../', 'http://１２７.０.０.１../', 'http://127。0。0。1。。/'],
    ...['http://93.184.216.34../', 'https://example.123../'], // a public one; one the parser rejects
  ])('refuses %s, an IP literal once its trailing dots go, before any lookup', async (url) => {
    expect(await get(url)).toEqual(BLOCKED);
    expect(dns.queries).toEqual([]);
    expect(dialed).toEqual([]);
  });

  test.each(SPECIAL_PURPOSE)('refuses a name that resolves into $range', async ({ addresses }) => {
    for (const [index, address] of addresses.entries()) {
      dns.set(`host-${index}.example.test`, [address]);
      expect(await get(`http://host-${index}.example.test/`), address).toEqual(BLOCKED);
    }
    expect(dns.queries).toContain('A host-0.example.test');
    expect(dialed).toEqual([]);
  });

  test('refuses a name with a public record and one from a range the library lets through', async () => {
    dns.set('mixed.example.test', ['93.184.216.34', '5f00::1']);
    expect(await get('http://mixed.example.test/')).toEqual(BLOCKED);
    expect(dialed).toEqual([]);
  });

  test('refuses a name that is public at the check and the metadata address at the connection', async () => {
    dns.set('rebind.example.test', ['93.184.216.34'], ['169.254.169.254']);
    expect(await get('http://rebind.example.test/')).toEqual(BLOCKED);
    // Resolved twice, once by the check and once by the connector, and never dialed.
    expect(dns.queries.filter((query) => query === 'A rebind.example.test')).toHaveLength(2);
    expect(dialed).toEqual([]);
  });

  test('does not refuse everything: a public name is dialed, at its first record, IPv4 before IPv6', async () => {
    dns.set('site.example.test', ['2606:4700:4700::1111', '93.184.216.34', '93.184.216.35']);
    // The test's connector opens nothing, so the fetch fails, but only after the dial.
    expect(await get('http://site.example.test/')).toEqual({ ok: false, kind: 'fetch_failed' });
    expect(await get('http://nowhere.example.test/')).toEqual({ ok: false, kind: 'fetch_failed' });
    expect(dialed).toEqual(['93.184.216.34']);
  });
});

describe('Criterion 3: the connector alone, the last check before a socket is opened', () => {
  const connect = createPinnedConnector(opensNothing);

  test.each(['127.0.0.1', '[::1]', '[::ffff:7f00:1]', '93.184.216.34', '[2606:4700:4700::1111]'])(
    'refuses a host that is an IP literal, even a public one: %s',
    async (hostname) => {
      const options = { hostname, host: hostname, protocol: 'http:', port: '' };
      const error = await new Promise((resolve) =>
        connect(options, (...result) => resolve(result[0])),
      );
      expect(error).toMatchObject({ name: 'GuardedFetchError', code: 'hostname_unsafe' });
      expect(dialed).toEqual([]);
      expect(dns.queries).toEqual([]);
    },
  );
});

describe('Criterion 4: the connector opens no socket once the deadline has fired', () => {
  const options = (hostname: string) => ({ hostname, host: hostname, protocol: 'http:', port: '' });
  const connectWith = (signal: AbortSignal, hostname: string) =>
    new Promise((resolve) =>
      createPinnedConnector(opensNothing, signal)(options(hostname), (...result) =>
        resolve(result[0]),
      ),
    );

  test('a lookup that returns a public address after the deadline fired: nothing dialed', async () => {
    dns.set('late.example.test', ['93.184.216.34']);
    const deadline = new AbortController();
    const connecting = connectWith(deadline.signal, 'late.example.test');
    deadline.abort(); // the lookup has started and not yet returned
    expect(await connecting).toBeInstanceOf(Error);
    expect(dns.queries).toContain('A late.example.test');
    expect(dialed).toEqual([]);
  });

  test('a deadline that fired before the connection was asked for: not even looked up', async () => {
    dns.set('late.example.test', ['93.184.216.34']);
    expect(await connectWith(AbortSignal.abort(), 'late.example.test')).toBeInstanceOf(Error);
    expect(dns.queries).toEqual([]);
    expect(dialed).toEqual([]);
  });

  test('with the deadline still open, the same lookup is dialed', async () => {
    dns.set('late.example.test', ['93.184.216.34']);
    await connectWith(new AbortController().signal, 'late.example.test');
    expect(dialed).toEqual(['93.184.216.34']);
  });
});

describe('Criterion 3: the rule for a resolved address, by itself', () => {
  test.each(SPECIAL_PURPOSE)('refuses $range', ({ addresses }) => {
    for (const address of addresses) expect(isPublicAddress(address), address).toBe(false);
  });

  test('lets public addresses through, and nothing that is not an address', () => {
    for (const address of PUBLIC_ADDRESSES) expect(isPublicAddress(address), address).toBe(true);
    for (const text of ['', 'example.com', '1.2.3', '[::1]', '2606:4700:4700::1111%eth0']) {
      expect(isPublicAddress(text), text).toBe(false);
    }
  });
});
