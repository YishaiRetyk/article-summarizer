import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { MAX_BODY_BYTES } from '../limits';
import { createSafeFetch, type SafeFetch } from './safe-fetch';
import { page, startLocalSite, type LocalSite } from './testing/local-site';
import { startStubNameserver, type StubNameserver } from './testing/stub-nameserver';

// Criterion 4: a local server and stubbed DNS. Every test asserts the address actually dialed:
// `site.dialed` holds each address the guard asked a socket for, and nothing else can reach the
// server (see testing/local-site.ts for what that seam bypasses and what it does not).

const HTML = { 'content-type': 'text/html; charset=utf-8' };
/** Public-looking addresses for the names of these tests. Nothing is ever sent to them. */
const ADDRESS = '93.184.216.34';
const hopAddress = (hop: number) => `93.184.216.${100 + hop}`;

let nameserver: StubNameserver;
let site: LocalSite;
let safeFetch: SafeFetch;
const options = () => ({ appUrl: 'https://app.example', signal: new AbortController().signal });

beforeAll(async () => {
  nameserver = await startStubNameserver();
  site = await startLocalSite();
});
afterAll(async () => {
  await site.stop();
  await nameserver.stop();
});
beforeEach(() => {
  nameserver.reset();
  site.reset();
  safeFetch = createSafeFetch({ openSocket: site.openSocket });
});

describe('a page that is served', () => {
  test('arrives as decoded HTML, from the address the name resolved to', async () => {
    nameserver.set('news.example.test', { a: [ADDRESS] });
    site.on('news.example.test', (_request, response) => {
      response.writeHead(200, HTML).end(page('<p>שלום</p>'));
    });

    const result = await safeFetch('http://news.example.test/article?id=7', options());

    expect(result).toEqual({ ok: true, html: page('<p>שלום</p>'), upstreamStatus: 200 });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
    expect(site.requests.map((request) => request.host + request.path)).toEqual([
      'news.example.test/article?id=7',
    ]);
  });

  test('carries the User-Agent of spec 6.5, and no cookie or credential', async () => {
    nameserver.set('news.example.test', { a: [ADDRESS] });
    site.on('news.example.test', (_request, response) => {
      response.writeHead(200, HTML).end(page('<p>hello</p>'));
    });

    await safeFetch('http://news.example.test/', options());

    const [{ headers }] = site.requests;
    expect(headers['user-agent']).toBe(
      'Mozilla/5.0 (compatible; ArticleSummarizer/1.0; +https://app.example)',
    );
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });
});

describe('a name with mixed public and private records', () => {
  test.each([
    ['a private IPv4 record after a public one', { a: [ADDRESS, '10.0.0.5'] }],
    ['a private IPv4 record before a public one', { a: ['192.168.1.10', ADDRESS] }],
    [
      'the metadata address among public ones',
      { a: [ADDRESS, '169.254.169.254', '93.184.216.35'] },
    ],
    ['a public IPv4 record and a loopback IPv6 record', { a: [ADDRESS], aaaa: ['::1'] }],
    ['a public IPv4 record and a unique-local IPv6 record', { a: [ADDRESS], aaaa: ['fd00::1'] }],
    [
      'a public IPv4 record and an IPv4-mapped loopback record',
      { a: [ADDRESS], aaaa: ['::ffff:127.0.0.1'] },
    ],
  ])('%s: refused, and nothing is dialed', async (_case, records) => {
    nameserver.set('mixed.example.test', records);
    site.on('mixed.example.test', (_request, response) => {
      response.writeHead(200, HTML).end(page('<p>must not be reached</p>'));
    });

    const result = await safeFetch('http://mixed.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'blocked_address' });
    expect(site.dialed).toEqual([]);
    expect(site.requests).toEqual([]);
  });
});

describe('a redirect', () => {
  function redirectFrom(host: string, location: string, status = 302) {
    site.on(host, (_request, response) => {
      response.writeHead(status, { location, 'set-cookie': 'session=1; Path=/' }).end();
    });
  }

  test.each([301, 302, 303, 307, 308])(
    '%i is followed by hand, to the address of the new name',
    async (status) => {
      nameserver.set('start.example.test', { a: [hopAddress(0)] });
      nameserver.set('end.example.test', { a: [hopAddress(1)] });
      redirectFrom('start.example.test', 'http://end.example.test/landing', status);
      site.on('end.example.test', (_request, response) => {
        response.writeHead(200, HTML).end(page('<p>landed</p>'));
      });

      const result = await safeFetch('http://start.example.test/', options());

      expect(result).toEqual({ ok: true, html: page('<p>landed</p>'), upstreamStatus: 200 });
      expect(site.dialed).toEqual([`${hopAddress(0)}:80`, `${hopAddress(1)}:80`]);
      // The cookie the first response set is not sent on.
      expect(site.requests[1].headers.cookie).toBeUndefined();
    },
  );

  test('a relative Location is resolved against the hop it came from', async () => {
    nameserver.set('start.example.test', { a: [ADDRESS] });
    site.on('start.example.test', (request, response) => {
      if (request.url === '/old/page') {
        response.writeHead(301, { location: '../new/page?x=1' }).end();
      } else {
        response.writeHead(200, HTML).end(page('<p>moved</p>'));
      }
    });

    const result = await safeFetch('http://start.example.test/old/page', options());

    expect(result).toMatchObject({ ok: true, html: page('<p>moved</p>') });
    expect(site.requests.map((request) => request.path)).toEqual(['/old/page', '/new/page?x=1']);
    // The second hop is resolved, validated and dialed afresh, although the name is the same.
    expect(site.dialed).toEqual([`${ADDRESS}:80`, `${ADDRESS}:80`]);
    expect(nameserver.queries.filter((query) => query === 'A start.example.test')).toHaveLength(4);
  });

  describe('to a private address, or to anything else the URL rules block, is refused, and only the first hop is dialed', () => {
    test.each([
      ['a name that resolves to a private address', 'http://inner.example.test/admin'],
      ['a name with mixed public and private records', 'http://mixed.example.test/'],
      ['a private IPv4 literal', 'http://10.0.0.5/'],
      ['the metadata address', 'http://169.254.169.254/latest/meta-data/'],
      ['loopback as one number', 'http://2130706433/'],
      ['an IPv6 loopback literal', 'http://[::1]/'],
      ['an IPv4-mapped IPv6 literal', 'http://[::ffff:10.0.0.5]/'],
      ['localhost', 'http://localhost/'],
      ['a name ending in .internal', 'http://metadata.google.internal/'],
      ['a host with no dot', 'http://intranet/'],
      ['a URL with a username and a password', 'http://someone:secret@end.example.test/'],
    ])('%s', async (_case, location) => {
      nameserver.set('start.example.test', { a: [ADDRESS] });
      nameserver.set('inner.example.test', { a: ['10.0.0.5'] });
      nameserver.set('mixed.example.test', { a: ['93.184.216.35', '172.16.0.9'] });
      nameserver.set('end.example.test', { a: ['93.184.216.36'] });
      redirectFrom('start.example.test', location);
      for (const host of ['inner.example.test', 'mixed.example.test', 'end.example.test']) {
        site.on(host, (_request, response) => {
          response.writeHead(200, HTML).end(page('<p>must not be reached</p>'));
        });
      }

      const result = await safeFetch('http://start.example.test/', options());

      expect(result).toEqual({ ok: false, kind: 'blocked_address' });
      expect(site.dialed).toEqual([`${ADDRESS}:80`]);
      expect(site.requests.map((request) => request.host)).toEqual(['start.example.test']);
    });
  });

  describe('to a forbidden port is refused, and only the first hop is dialed', () => {
    test.each([
      ['8080 on another name', 'http://end.example.test:8080/'],
      ['8443 on https', 'https://end.example.test:8443/'],
      ['22 on the same name', 'http://start.example.test:22/'],
      ['443 on http', 'http://end.example.test:443/'],
      ['6379, relative to the same scheme', '//end.example.test:6379/'],
    ])('%s', async (_case, location) => {
      nameserver.set('start.example.test', { a: [ADDRESS] });
      nameserver.set('end.example.test', { a: ['93.184.216.36'] });
      redirectFrom('start.example.test', location);

      const result = await safeFetch('http://start.example.test/', options());

      expect(result).toEqual({ ok: false, kind: 'blocked_address' });
      expect(site.dialed).toEqual([`${ADDRESS}:80`]);
      // The target was refused by its URL alone: its name was never looked up.
      expect(nameserver.queries).not.toContain('A end.example.test');
    });
  });

  test.each([
    ['to another scheme', 'ftp://end.example.test/file'],
    ['to a file', 'file:///etc/passwd'],
    ['with no Location', undefined],
    ['to something that is not a URL', 'http://'],
  ])('%s is a failed fetch, and only the first hop is dialed', async (_case, location) => {
    nameserver.set('start.example.test', { a: [ADDRESS] });
    site.on('start.example.test', (_request, response) => {
      response.writeHead(302, location === undefined ? {} : { location }).end();
    });

    const result = await safeFetch('http://start.example.test/', options());

    expect(result).toMatchObject({ ok: false, kind: 'fetch_failed' });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  /** hop-0 redirects to hop-1, and so on; the name numbered `pageAt` serves the page. */
  function chain(pageAt: number) {
    for (let hop = 0; hop <= 7; hop += 1) {
      nameserver.set(`hop-${hop}.example.test`, { a: [hopAddress(hop)] });
      site.on(`hop-${hop}.example.test`, (_request, response) => {
        if (hop === pageAt) {
          response.writeHead(200, HTML).end(page(`<p>hop ${hop}</p>`));
        } else {
          response.writeHead(302, { location: `http://hop-${hop + 1}.example.test/` }).end();
        }
      });
    }
  }

  test('five hops are followed', async () => {
    chain(5);

    const result = await safeFetch('http://hop-0.example.test/', options());

    expect(result).toEqual({ ok: true, html: page('<p>hop 5</p>'), upstreamStatus: 200 });
    expect(site.dialed).toEqual([0, 1, 2, 3, 4, 5].map((hop) => `${hopAddress(hop)}:80`));
  });

  test('a sixth hop is refused: its address is never looked up or dialed', async () => {
    chain(6);

    const result = await safeFetch('http://hop-0.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'fetch_failed', upstreamStatus: 302 });
    expect(site.dialed).toEqual([0, 1, 2, 3, 4, 5].map((hop) => `${hopAddress(hop)}:80`));
    expect(site.requests.map((request) => request.host)).not.toContain('hop-6.example.test');
    expect(nameserver.queries).not.toContain('A hop-6.example.test');
  });
});

describe('the 2 MB limit on the decoded body', () => {
  const filler = (bytes: number) => Buffer.alloc(bytes, 'a');

  test('a compressed body that decodes past 2 MB is rejected, not truncated', async () => {
    const compressed = gzipSync(filler(MAX_BODY_BYTES + 1));
    expect(compressed.length).toBeLessThan(10_000);
    nameserver.set('big.example.test', { a: [ADDRESS] });
    site.on('big.example.test', (_request, response) => {
      response
        .writeHead(200, {
          ...HTML,
          'content-encoding': 'gzip',
          'content-length': compressed.length,
        })
        .end(compressed);
    });

    const result = await safeFetch('http://big.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'page_too_large', upstreamStatus: 200 });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test('a few kilobytes that decode to 40 MB are rejected long before the end', async () => {
    const compressed = gzipSync(filler(40 * 1024 * 1024));
    expect(compressed.length).toBeLessThan(100_000);
    nameserver.set('big.example.test', { a: [ADDRESS] });
    site.on('big.example.test', (_request, response) => {
      response.writeHead(200, { ...HTML, 'content-encoding': 'gzip' }).end(compressed);
    });

    const result = await safeFetch('http://big.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'page_too_large', upstreamStatus: 200 });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test('a compressed body that decodes to exactly 2 MB is accepted whole', async () => {
    nameserver.set('big.example.test', { a: [ADDRESS] });
    site.on('big.example.test', (_request, response) => {
      response
        .writeHead(200, { ...HTML, 'content-encoding': 'gzip' })
        .end(gzipSync(filler(MAX_BODY_BYTES)));
    });

    const result = await safeFetch('http://big.example.test/', options());

    expect(result.ok && result.html.length).toBe(MAX_BODY_BYTES);
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test('an uncompressed body past 2 MB with no Content-Length is rejected while it streams', async () => {
    nameserver.set('big.example.test', { a: [ADDRESS] });
    site.on('big.example.test', (_request, response) => {
      response.writeHead(200, HTML);
      response.write(filler(MAX_BODY_BYTES));
      response.end('a');
    });

    const result = await safeFetch('http://big.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'page_too_large', upstreamStatus: 200 });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test('a Content-Length over 2 MB is rejected early, before any of the body is sent', async () => {
    let closedBeforeBody = false;
    nameserver.set('big.example.test', { a: [ADDRESS] });
    site.on('big.example.test', (_request, response) => {
      // The headers go out; the body is held back until the client has gone.
      response.writeHead(200, { ...HTML, 'content-length': MAX_BODY_BYTES + 1 });
      response.flushHeaders();
      response.on('close', () => {
        closedBeforeBody = true;
      });
    });

    const result = await safeFetch('http://big.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'page_too_large', upstreamStatus: 200 });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
    await vi.waitFor(() => expect(closedBeforeBody).toBe(true));
  });
});

describe('a brotli response', () => {
  test('is refused before it is decoded, and brotli was never asked for', async () => {
    nameserver.set('br.example.test', { a: [ADDRESS] });
    site.on('br.example.test', (_request, response) => {
      response
        .writeHead(200, { ...HTML, 'content-encoding': 'br' })
        .end(brotliCompressSync(page('<p>compressed</p>')));
    });

    const result = await safeFetch('http://br.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'fetch_failed' });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
    expect(site.requests[0].headers['accept-encoding']).toBe('gzip, deflate');
  });

  test('is refused when brotli is one of several codings', async () => {
    nameserver.set('br.example.test', { a: [ADDRESS] });
    site.on('br.example.test', (_request, response) => {
      response
        .writeHead(200, { ...HTML, 'content-encoding': 'gzip, br' })
        .end(brotliCompressSync(gzipSync(page('<p>compressed twice</p>'))));
    });

    const result = await safeFetch('http://br.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'fetch_failed' });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test('gzip, which is allowed, is decoded', async () => {
    nameserver.set('gz.example.test', { a: [ADDRESS] });
    site.on('gz.example.test', (_request, response) => {
      response
        .writeHead(200, { ...HTML, 'content-encoding': 'gzip' })
        .end(gzipSync(page('<p>gzip</p>')));
    });

    const result = await safeFetch('http://gz.example.test/', options());

    expect(result).toEqual({ ok: true, html: page('<p>gzip</p>'), upstreamStatus: 200 });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });
});

describe('a response slower than the deadline', () => {
  // The deadline is 10 s in production. These tests build safeFetch with a short one.
  const DEADLINE_MS = 250;
  const slow = () => createSafeFetch({ openSocket: site.openSocket, timeoutMs: DEADLINE_MS });

  async function timed<T>(run: () => Promise<T>): Promise<{ result: T; elapsed: number }> {
    const start = performance.now();
    const result = await run();
    return { result, elapsed: performance.now() - start };
  }

  test('headers that never come', async () => {
    safeFetch = slow();
    nameserver.set('slow.example.test', { a: [ADDRESS] });
    site.on('slow.example.test', () => {
      // Accepts the request and never answers.
    });

    const { result, elapsed } = await timed(() =>
      safeFetch('http://slow.example.test/', options()),
    );

    expect(result).toEqual({ ok: false, kind: 'fetch_timeout' });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
    expect(elapsed).toBeGreaterThanOrEqual(DEADLINE_MS - 50);
    expect(elapsed).toBeLessThan(DEADLINE_MS + 1_500);
  });

  test('a body that stalls after the headers: the deadline covers the body too', async () => {
    safeFetch = slow();
    nameserver.set('slow.example.test', { a: [ADDRESS] });
    site.on('slow.example.test', (_request, response) => {
      response.writeHead(200, HTML);
      response.write('<!doctype html><p>the first part, and then nothing');
    });

    const { result, elapsed } = await timed(() =>
      safeFetch('http://slow.example.test/', options()),
    );

    expect(result).toEqual({ ok: false, kind: 'fetch_timeout', upstreamStatus: 200 });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
    expect(elapsed).toBeGreaterThanOrEqual(DEADLINE_MS - 50);
    expect(elapsed).toBeLessThan(DEADLINE_MS + 1_500);
  });

  test('a chain whose hops are each fast enough but together are not: one deadline for the whole chain', async () => {
    safeFetch = slow();
    for (let hop = 0; hop <= 5; hop += 1) {
      nameserver.set(`hop-${hop}.example.test`, { a: [hopAddress(hop)] });
      site.on(`hop-${hop}.example.test`, (_request, response) => {
        setTimeout(() => {
          response.writeHead(302, { location: `http://hop-${hop + 1}.example.test/` }).end();
        }, 100);
      });
    }

    const { result, elapsed } = await timed(() =>
      safeFetch('http://hop-0.example.test/', options()),
    );

    expect(result).toEqual({ ok: false, kind: 'fetch_timeout' });
    // Each hop answers within the deadline and the chain would end, refused, at its sixth hop
    // after 600 ms. Three hops of 100 ms do not fit in 250 ms: the dials stop where the time
    // ran out.
    expect(site.dialed.length).toBeLessThanOrEqual(3);
    expect(site.dialed[0]).toBe(`${hopAddress(0)}:80`);
    expect(elapsed).toBeLessThan(DEADLINE_MS + 1_500);
  });

  test("the caller's own signal ends the fetch the same way", async () => {
    nameserver.set('slow.example.test', { a: [ADDRESS] });
    site.on('slow.example.test', () => {});
    const routeDeadline = new AbortController();
    setTimeout(() => routeDeadline.abort(), 100);

    const result = await safeFetch('http://slow.example.test/', {
      appUrl: 'https://app.example',
      signal: routeDeadline.signal,
    });

    expect(result).toEqual({ ok: false, kind: 'fetch_timeout' });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test('a signal that has already fired: nothing is looked up or dialed', async () => {
    nameserver.set('slow.example.test', { a: [ADDRESS] });

    const result = await safeFetch('http://slow.example.test/', {
      appUrl: 'https://app.example',
      signal: AbortSignal.abort(),
    });

    expect(result).toEqual({ ok: false, kind: 'fetch_timeout' });
    expect(site.dialed).toEqual([]);
    expect(nameserver.queries).toEqual([]);
  });
});
