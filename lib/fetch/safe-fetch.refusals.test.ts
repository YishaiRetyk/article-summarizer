import { isIP } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { Connector } from './connector';
import { createSafeFetch } from './safe-fetch';
import { PUBLIC_ADDRESSES, SPECIAL_PURPOSE } from './testing/special-purpose';
import { startStubNameserver, type StubNameserver } from './testing/stub-nameserver';

// Criterion 3: with no network, safeFetch refuses every special-purpose range and every
// alternate spelling of an IP literal. There is no server here at all. Names resolve through
// the stub nameserver; a socket that the guard asked for would be written down in `dialed`,
// and every test asserts that none was.

let nameserver: StubNameserver;
const dialed: string[] = [];
const wouldDial: Connector = (options, callback) => {
  dialed.push(options.hostname);
  callback(new Error('this test opens no socket'), null);
};
const safeFetch = createSafeFetch({ openSocket: wouldDial });
const options = () => ({ appUrl: 'https://app.example', signal: new AbortController().signal });

beforeAll(async () => {
  nameserver = await startStubNameserver();
});
afterAll(async () => {
  await nameserver.stop();
});
beforeEach(() => {
  nameserver.reset();
  dialed.length = 0;
});

describe('an IP literal is refused in every spelling, before any lookup', () => {
  const spellings: Array<[spelling: string, url: string]> = [
    ['dotted decimal', 'http://127.0.0.1/'],
    ['one decimal number', 'http://2130706433/'],
    ['one octal number', 'http://017700000001/'],
    ['one hex number', 'http://0x7f000001/'],
    ['hex in capitals', 'http://0X7F000001/'],
    ['octal octets', 'http://0177.0.0.01/'],
    ['hex octets', 'http://0x7f.0x0.0x0.0x1/'],
    ['mixed bases', 'http://0x7f.0.0.1/'],
    ['short form, two parts', 'http://127.1/'],
    ['short form, three parts', 'http://127.0.1/'],
    ['short form, hex first part', 'http://0x7f.1/'],
    ['a trailing dot', 'http://127.0.0.1./'],
    ['percent-encoded digits', 'http://%31%32%37%2e%30%2e%30%2e%31/'],
    ['full-width digits', 'http://１２７.０.０.１/'],
    ['the metadata address, dotted', 'http://169.254.169.254/latest/meta-data/'],
    ['the metadata address, as one number', 'http://2852039166/'],
    ['the metadata address, in hex', 'http://0xa9fea9fe/'],
    ['a private address, as one number', 'http://167772161/'],
    ['zero', 'http://0/'],
    ['zero, dotted', 'http://0.0.0.0/'],
    ['bracketed IPv6 loopback', 'http://[::1]/'],
    ['bracketed IPv6 loopback, in full', 'http://[0:0:0:0:0:0:0:1]/'],
    [
      'bracketed IPv6 loopback, with leading zeros',
      'http://[0000:0000:0000:0000:0000:0000:0000:0001]/',
    ],
    ['bracketed IPv6 unspecified', 'http://[::]/'],
    ['IPv4-mapped IPv6, dotted', 'http://[::ffff:127.0.0.1]/'],
    ['IPv4-mapped IPv6, hex', 'http://[::ffff:7f00:1]/'],
    ['IPv4-mapped IPv6, in capitals', 'http://[::FFFF:7F00:1]/'],
    ['IPv4-mapped IPv6, in full', 'http://[0:0:0:0:0:ffff:127.0.0.1]/'],
    ['IPv4-mapped IPv6, the metadata address', 'http://[::ffff:169.254.169.254]/'],
    ['IPv4-compatible IPv6', 'http://[::127.0.0.1]/'],
    ['NAT64 carrying loopback', 'http://[64:ff9b::7f00:1]/'],
    ['6to4 carrying a private address', 'http://[2002:a00:1::1]/'],
    ['bracketed IPv6 unique local', 'http://[fd00:ec2::254]/'],
    ['bracketed IPv6 link-local', 'http://[fe80::1]/'],
    ['a public IPv4 literal', 'http://93.184.216.34/'],
    ['a public IPv6 literal', 'https://[2606:4700:4700::1111]/'],
    ['https, not only http', 'https://127.0.0.1/'],
  ];

  test.each(spellings)('%s: %s', async (_spelling, url) => {
    expect(await safeFetch(url, options())).toEqual({ ok: false, kind: 'blocked_address' });
    expect(dialed).toEqual([]);
    expect(nameserver.queries).toEqual([]);
  });

  test.each(SPECIAL_PURPOSE)('a literal from $range', async ({ addresses }) => {
    for (const address of addresses) {
      const url = isIP(address) === 6 ? `http://[${address}]/` : `http://${address}/`;
      expect(await safeFetch(url, options()), url).toEqual({ ok: false, kind: 'blocked_address' });
    }
    expect(dialed).toEqual([]);
    expect(nameserver.queries).toEqual([]);
  });
});

describe('a name is refused when it resolves to a special-purpose address', () => {
  test.each(SPECIAL_PURPOSE)('$range', async ({ addresses }) => {
    for (const [index, address] of addresses.entries()) {
      const name = `host-${index}.example.test`;
      nameserver.set(name, isIP(address) === 4 ? { a: [address] } : { aaaa: [address] });
      const result = await safeFetch(`http://${name}/`, options());
      expect(result, address).toEqual({ ok: false, kind: 'blocked_address' });
    }
    expect(nameserver.queries).toContain('A host-0.example.test');
    expect(dialed).toEqual([]);
  });

  test('a name that resolves to a public address at the check and to the metadata address at the connection', async () => {
    nameserver.set('rebind.example.test', { a: ['93.184.216.34'] }, { a: ['169.254.169.254'] });
    const result = await safeFetch('http://rebind.example.test/', options());
    expect(result).toEqual({ ok: false, kind: 'blocked_address' });
    // Resolved twice, once by the check and once by the connector, and never dialed.
    expect(nameserver.queries.filter((query) => query === 'A rebind.example.test')).toHaveLength(2);
    expect(dialed).toEqual([]);
  });

  test('a name refused by name alone is never looked up', async () => {
    for (const url of ['http://localhost/', 'http://db.internal/', 'http://printer.local/']) {
      expect(await safeFetch(url, options())).toEqual({ ok: false, kind: 'blocked_address' });
    }
    expect(nameserver.queries).toEqual([]);
    expect(dialed).toEqual([]);
  });
});

describe('the refusals are not a refusal of everything', () => {
  test.each(PUBLIC_ADDRESSES)('a name that resolves to %s is dialed there', async (address) => {
    nameserver.set(
      'site.example.test',
      isIP(address) === 4 ? { a: [address] } : { aaaa: [address] },
    );
    const result = await safeFetch('http://site.example.test/', options());
    // The test's connector opens nothing, so the fetch fails, but only after the dial.
    expect(result).toEqual({ ok: false, kind: 'fetch_failed' });
    expect(dialed).toEqual([address]);
  });

  test('a name that does not resolve is a failed fetch, not a blocked address', async () => {
    const result = await safeFetch('http://nowhere.example.test/', options());
    expect(result).toEqual({ ok: false, kind: 'fetch_failed' });
    expect(dialed).toEqual([]);
  });
});
