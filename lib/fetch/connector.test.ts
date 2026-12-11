import { isIP } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createPinnedConnector, type Connector } from './connector';
import { PUBLIC_ADDRESSES, SPECIAL_PURPOSE } from './testing/special-purpose';
import { startStubNameserver, type StubNameserver } from './testing/stub-nameserver';

// The connector is the guard's last step: what it lets through is dialed. These tests have no
// network: names resolve through the stub nameserver, and no socket is ever opened. `opened`
// holds what the connector asked a socket for.

type Opened = { hostname: string; port: string; servername?: string };

let nameserver: StubNameserver;
const opened: Opened[] = [];
const neverOpens: Connector = (options, callback) => {
  opened.push({ hostname: options.hostname, port: options.port, servername: options.servername });
  callback(new Error('this test opens no socket'), null);
};
const connect = createPinnedConnector(neverOpens);

/** Asks the connector for a connection to `hostname`, and resolves with the error it reports. */
function connectTo(hostname: string): Promise<Error | null> {
  return new Promise((resolve) => {
    connect({ hostname, host: hostname, protocol: 'http:', port: '' }, (...result) =>
      resolve(result[0]),
    );
  });
}

function records(address: string) {
  return isIP(address) === 4 ? { a: [address] } : { aaaa: [address] };
}

beforeAll(async () => {
  nameserver = await startStubNameserver();
});
afterAll(async () => {
  await nameserver.stop();
});
beforeEach(() => {
  nameserver.reset();
  opened.length = 0;
});

describe('a host that is an IP literal is refused without a lookup', () => {
  test.each(SPECIAL_PURPOSE)('$range', async ({ addresses }) => {
    for (const address of addresses) {
      const error = await connectTo(address);
      expect(error, address).toMatchObject({ name: 'GuardedFetchError', code: 'hostname_unsafe' });
    }
    expect(opened).toEqual([]);
    expect(nameserver.queries).toEqual([]);
  });

  test.each(['[::1]', '[::ffff:127.0.0.1]', '[fd00:ec2::254]', '[2606:4700:4700::1111]'])(
    'in brackets: %s',
    async (hostname) => {
      expect(await connectTo(hostname)).toMatchObject({ code: 'hostname_unsafe' });
      expect(opened).toEqual([]);
    },
  );

  test.each(PUBLIC_ADDRESSES)('even a public one: %s', async (address) => {
    expect(await connectTo(address)).toMatchObject({ code: 'hostname_unsafe' });
    expect(opened).toEqual([]);
    expect(nameserver.queries).toEqual([]);
  });
});

describe('a name that resolves to a special-purpose address is refused', () => {
  test.each(SPECIAL_PURPOSE)('$range', async ({ addresses }) => {
    for (const [index, address] of addresses.entries()) {
      const name = `host-${index}.example.test`;
      nameserver.set(name, records(address));
      const error = await connectTo(name);
      expect(error, address).toMatchObject({ name: 'GuardedFetchError', code: 'hostname_unsafe' });
    }
    expect(nameserver.queries).toContain('A host-0.example.test');
    expect(opened).toEqual([]);
  });

  test('one special-purpose record among public ones refuses the name', async () => {
    nameserver.set('mixed.example.test', { a: ['93.184.216.34', '10.0.0.5', '93.184.216.35'] });
    expect(await connectTo('mixed.example.test')).toMatchObject({ code: 'hostname_unsafe' });
    expect(opened).toEqual([]);
  });

  test('a public IPv4 record with a special-purpose IPv6 record refuses the name', async () => {
    nameserver.set('mixed.example.test', { a: ['93.184.216.34'], aaaa: ['fd00::1'] });
    expect(await connectTo('mixed.example.test')).toMatchObject({ code: 'hostname_unsafe' });
    expect(opened).toEqual([]);
  });

  test('a range the library lets through, beside a public record, refuses the name', async () => {
    nameserver.set('mixed.example.test', { a: ['93.184.216.34'], aaaa: ['5f00::1'] });
    expect(await connectTo('mixed.example.test')).toMatchObject({ code: 'hostname_unsafe' });
    expect(opened).toEqual([]);
  });
});

describe('a name with no usable answer opens nothing', () => {
  test('a name that does not exist', async () => {
    expect(await connectTo('nowhere.example.test')).toBeInstanceOf(Error);
    expect(opened).toEqual([]);
  });

  test('a name with no address records', async () => {
    nameserver.set('empty.example.test', {});
    expect(await connectTo('empty.example.test')).toBeInstanceOf(Error);
    expect(opened).toEqual([]);
  });
});

describe('a name that resolves to public addresses is dialed at the address validated', () => {
  test.each(PUBLIC_ADDRESSES)('%s', async (address) => {
    nameserver.set('site.example.test', records(address));
    await connectTo('site.example.test');
    expect(opened).toEqual([{ hostname: address, port: '', servername: 'site.example.test' }]);
  });

  test('of several records the first is dialed, IPv4 before IPv6, and no name is passed on', async () => {
    nameserver.set('site.example.test', {
      a: ['93.184.216.34', '93.184.216.35'],
      aaaa: ['2606:4700:4700::1111'],
    });
    await connectTo('site.example.test');
    expect(opened).toEqual([
      { hostname: '93.184.216.34', port: '', servername: 'site.example.test' },
    ]);
  });
});
