import type { RequestListener } from 'node:http';
import { brotliCompressSync, gzipSync, zstdCompressSync } from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { extractArticle } from '../extract/extract';
import { MAX_BODY_BYTES } from '../limits';
import { createSafeFetch } from './safe-fetch';
import { html, localSite, redirect } from './testing/local-site';
import { stubDns } from './testing/stub-dns';
import { windows1255 } from './testing/windows-1255';

// A local server and stubbed DNS. `site.dialed` holds each address the guard asked a socket
// for: the address actually dialed. See testing/local-site.ts for what that seam bypasses.
const dns = stubDns();
const site = localSite();

/** Public-looking addresses for the names of these tests. Nothing is ever sent to them. */
const address = (n: number) => `93.184.216.${n}`;
const name = (n: number) => `site-${n}.example.test`;
const dialedTo = (...ns: number[]) => ns.map((n) => `${address(n)}:80`);
/** Gives site number `n` its own address and what it serves. */
function serve(n: number, handler: RequestListener, addresses = [address(n)]) {
  dns.set(name(n), addresses);
  site.on(name(n), handler);
}
const options = () => ({ appUrl: 'https://app.example', signal: new AbortController().signal });
const get = (n: number, path = '/', seams = {}) =>
  createSafeFetch({ openSocket: site.openSocket, ...seams })(`http://${name(n)}${path}`, options());
const PAGE = '<!doctype html><title>Page</title><p>שלום</p>';
const BLOCKED = { ok: false, kind: 'blocked_address' };

describe('Criterion 4: a local server and stubbed DNS', () => {
  test('a page arrives decoded, from the address its name resolved to, with the User-Agent of spec 6.5', async () => {
    serve(1, html(PAGE));
    expect(await get(1, '/article?id=7')).toEqual({ ok: true, html: PAGE, upstreamStatus: 200 });
    expect(site.dialed).toEqual(dialedTo(1));
    const [{ path, headers }] = site.requests;
    expect(path).toBe('/article?id=7');
    expect(headers['user-agent']).toBe(
      'Mozilla/5.0 (compatible; ArticleSummarizer/1.0; +https://app.example)',
    );
    expect(headers.cookie ?? headers.authorization).toBeUndefined();
  });

  test.each([
    ['a private record after a public one', [address(1), '10.0.0.5']],
    ['the metadata address before a public one', ['169.254.169.254', address(1)]],
    ['a public IPv4 record and a loopback IPv6 record', [address(1), '::1']],
  ])('mixed public and private records (%s): refused, nothing dialed', async (_case, addresses) => {
    serve(1, html(PAGE), addresses);
    expect(await get(1)).toEqual(BLOCKED);
    expect(site.dialed).toEqual([]);
    expect(site.requests).toEqual([]);
  });

  test.each([301, 302, 303, 307, 308])(
    'a %i is followed by hand to the address of the new name',
    async (status) => {
      serve(1, redirect(`http://${name(2)}/landing`, status));
      serve(2, html(PAGE));
      expect(await get(1)).toEqual({ ok: true, html: PAGE, upstreamStatus: 200 });
      expect(site.dialed).toEqual(dialedTo(1, 2));
      expect(site.requests[1].headers.cookie).toBeUndefined(); // the first hop's cookie stays behind
    },
  );

  test.each([
    `http://${name(2)}/admin`, // a name that resolves to a private address
    `http://${name(3)}/`, // a name with mixed public and private records
    ...['http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data/', 'http://2130706433/'],
    ...['http://[::1]/', 'http://[::ffff:10.0.0.5]/', 'http://localhost/', 'http://db.internal/'],
    'https://127.1../', // an IP literal once its trailing dots are removed
  ])(
    'a redirect to a private address (%s): refused, only the first hop dialed',
    async (location) => {
      serve(1, redirect(location));
      serve(2, html(PAGE), ['10.0.0.5']);
      serve(3, html(PAGE), [address(3), '172.16.0.9']);
      expect(await get(1)).toEqual(BLOCKED);
      expect(site.dialed).toEqual(dialedTo(1));
      expect(site.requests).toHaveLength(1);
    },
  );

  test.each([
    ...[`http://${name(2)}:8080/`, `https://${name(2)}:8443/`, `http://${name(2)}:443/`],
    ...[`//${name(2)}:6379/`, `http://${name(1)}:22/`],
    `http://someone:secret@${name(2)}/`, // and a username, which 6.3 blocks beside the port
  ])(
    'a redirect to a forbidden port (%s): refused, only the first hop dialed',
    async (location) => {
      serve(1, redirect(location));
      serve(2, html(PAGE));
      expect(await get(1)).toEqual(BLOCKED);
      expect(site.dialed).toEqual(dialedTo(1));
      expect(dns.queries).not.toContain(`A ${name(2)}`); // refused by its URL alone
    },
  );

  test.each(['ftp://site-2.example.test/', 'file:///etc/passwd', 'http://', undefined])(
    'a redirect to what is not a web address (%s) is a failed fetch',
    async (location) => {
      serve(1, html('', location ? { location } : {}, 302));
      expect(await get(1)).toMatchObject({ ok: false, kind: 'fetch_failed' });
      expect(site.dialed).toEqual(dialedTo(1));
    },
  );

  test.each([
    [
      'an absolute one the parser would shorten',
      `http://${name(2)}/${'a'.repeat(2_100)}/../article`,
    ],
    ['a relative one the parser would shorten', `/${'a'.repeat(2_100)}/../article`],
    ['a relative one that resolves past 2,048', `/${'a'.repeat(2_040)}`],
  ])(
    'a redirect whose target is over 2,048 characters (%s) is a failed fetch',
    async (_case, location) => {
      serve(1, redirect(location));
      serve(2, html(PAGE));
      expect(await get(1)).toEqual({ ok: false, kind: 'fetch_failed', upstreamStatus: 302 });
      expect(site.dialed).toEqual(dialedTo(1));
      expect(site.requests).toHaveLength(1);
    },
  );

  test('a redirect target of exactly 2,048 characters is followed', async () => {
    const location = `http://${name(2)}/`.padEnd(2_048, 'a');
    serve(1, redirect(location));
    serve(2, html(PAGE));
    expect(await get(1)).toEqual({ ok: true, html: PAGE, upstreamStatus: 200 });
    expect(site.dialed).toEqual(dialedTo(1, 2));
  });

  /** Site 10 redirects to site 11, and so on; site `10 + pageAfter` serves the page. */
  function chain(pageAfter: number, delayMs = 0) {
    for (let n = 10; n <= 17; n += 1) {
      const handler = n === 10 + pageAfter ? html(PAGE) : redirect(`http://${name(n + 1)}/`);
      serve(n, (request, response) => void setTimeout(handler, delayMs, request, response));
    }
  }

  test('five hops are followed; a sixth is refused, its address never looked up or dialed', async () => {
    chain(5);
    expect(await get(10)).toEqual({ ok: true, html: PAGE, upstreamStatus: 200 });
    expect(site.dialed).toEqual(dialedTo(10, 11, 12, 13, 14, 15));
    site.dialed.length = 0;
    chain(6);
    expect(await get(10)).toEqual({ ok: false, kind: 'fetch_failed', upstreamStatus: 302 });
    expect(site.dialed).toEqual(dialedTo(10, 11, 12, 13, 14, 15));
    expect(dns.queries).not.toContain(`A ${name(16)}`);
  });

  const TOO_LARGE = { ok: false, kind: 'page_too_large', upstreamStatus: 200 };
  const gzipped = (bytes: number) =>
    html(gzipSync(Buffer.alloc(bytes, 'a')), { 'content-encoding': 'gzip' });

  test('a compressed body that decodes past 2 MB is rejected, not truncated; exactly 2 MB is whole', async () => {
    expect(gzipSync(Buffer.alloc(MAX_BODY_BYTES + 1, 'a')).length).toBeLessThan(10_000);
    serve(1, gzipped(MAX_BODY_BYTES + 1));
    expect(await get(1)).toEqual(TOO_LARGE);
    expect(site.dialed).toEqual(dialedTo(1));
    serve(2, gzipped(MAX_BODY_BYTES));
    const whole = await get(2);
    expect(whole.ok && whole.html.length).toBe(MAX_BODY_BYTES);
  });

  test('a Content-Length over 2 MB is rejected early, on the header: no body is ever sent', async () => {
    serve(1, html('', { 'content-length': MAX_BODY_BYTES + 1 }));
    expect(await get(1)).toEqual(TOO_LARGE);
    expect(site.dialed).toEqual(dialedTo(1));
  });

  // Brotli by spec 6.5. zstd too: undici would decode it unasked, and it is not asked for.
  test.each([
    ['a brotli', 'br', brotliCompressSync(PAGE)],
    ['a zstd', 'zstd', zstdCompressSync(PAGE)],
    ['a gzip then brotli', 'gzip, br', brotliCompressSync(gzipSync(PAGE))],
  ])(
    '%s response is refused before it is decoded, and was never asked for',
    async (_, coding, body) => {
      serve(1, html(body, { 'content-encoding': coding }));
      expect(await get(1)).toEqual({ ok: false, kind: 'fetch_failed', upstreamStatus: 200 });
      expect(site.dialed).toEqual(dialedTo(1));
      expect(site.requests[0].headers['accept-encoding']).toBe('gzip, deflate');
    },
  );

  // The deadline is 10 s in production; these tests build safeFetch with a short one.
  const SHORT = { timeoutMs: 250 };
  const timed = async <T>(run: () => Promise<T>) => {
    const start = performance.now();
    return { result: await run(), ms: performance.now() - start };
  };

  test('slower than the deadline, headers that never come: a timeout', async () => {
    serve(1, () => {});
    const { result, ms } = await timed(() => get(1, '/', SHORT));
    expect(result).toEqual({ ok: false, kind: 'fetch_timeout' });
    expect(site.dialed).toEqual(dialedTo(1));
    expect(ms).toBeGreaterThanOrEqual(200);
    expect(ms).toBeLessThan(2_000);
  });

  test('slower than the deadline, a body that stalls: the deadline covers the body', async () => {
    serve(1, (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' }).write('<p>the first part');
    });
    const { result, ms } = await timed(() => get(1, '/', SHORT));
    expect(result).toEqual({ ok: false, kind: 'fetch_timeout', upstreamStatus: 200 });
    expect(site.dialed).toEqual(dialedTo(1));
    expect(ms).toBeLessThan(2_000);
  });

  test('slower than the deadline, hops of 100 ms each: one deadline for the whole chain', async () => {
    chain(5, 100); // would end with its page after 600 ms
    const { result, ms } = await timed(() => get(10, '/', SHORT));
    expect(result).toEqual({ ok: false, kind: 'fetch_timeout' });
    // The dials stop where the time ran out, and each hop was dialed at its own name's address.
    expect(site.dialed.length).toBeGreaterThanOrEqual(2);
    expect(site.dialed.length).toBeLessThanOrEqual(3);
    expect(site.dialed).toEqual(dialedTo(10, 11, 12).slice(0, site.dialed.length));
    expect(ms).toBeLessThan(2_000);
  });

  test("the caller's signal ends the fetch the same way", async () => {
    serve(1, () => {});
    const safeFetch = createSafeFetch({ openSocket: site.openSocket });
    const signal = AbortSignal.timeout(100);
    const result = await safeFetch(`http://${name(1)}/`, { appUrl: 'https://app.example', signal });
    expect(result).toEqual({ ok: false, kind: 'fetch_timeout' });
    expect(site.dialed).toEqual(dialedTo(1));
  });
});

describe('Criterion 5: content type and upstream status', () => {
  test.each([
    ...['application/pdf', 'application/json', 'text/plain; charset=utf-8', 'image/png'],
    ...['application/xml', 'text/html-like', undefined],
  ])('a content type that is not HTML (%s) is refused before the body is read', async (type) => {
    // The server sends the headers and holds the body back. safeFetch must answer anyway: it
    // cannot have read a body that was never sent. Then the server sees the client leave.
    let bodySent = false;
    let clientLeft = false;
    serve(1, (_request, response) => {
      response.writeHead(200, type ? { 'content-type': type } : {});
      response.flushHeaders();
      response.on('close', () => void (clientLeft = true));
      const sendBody = () => clientLeft || response.end('%PDF-1.7', () => void (bodySent = true));
      setTimeout(sendBody, 1_500).unref();
    });
    expect(await get(1)).toEqual({ ok: false, kind: 'not_html', upstreamStatus: 200 });
    await vi.waitFor(() => expect(clientLeft).toBe(true));
    expect(bodySent).toBe(false);
    expect(site.dialed).toEqual(dialedTo(1));
  });

  test.each(['text/html', ' TEXT/HTML ;charset=UTF-8', 'application/xhtml+xml'])(
    'the HTML content type %j is read',
    async (type) => {
      serve(1, html(PAGE, { 'content-type': type }));
      expect(await get(1)).toEqual({ ok: true, html: PAGE, upstreamStatus: 200 });
    },
  );

  test.each([
    ...[401, 403].map((status) => [status, 'upstream_forbidden'] as const),
    ...[404, 410].map((status) => [status, 'upstream_not_found'] as const),
    ...[400, 429, 500, 503, 304].map((status) => [status, 'fetch_failed'] as const),
  ])('upstream %i is %s', async (status, kind) => {
    serve(1, html('<p>an error page</p>', {}, status));
    expect(await get(1)).toEqual({ ok: false, kind, upstreamStatus: status });
    expect(site.dialed).toEqual(dialedTo(1));
  });

  // A blocked encoding is refused before any body is decoded, but it does not hide the status:
  // the status is judged as it would be with any other body, and only a 2xx is a failed fetch.
  test.each([
    [404, 'br', 'upstream_not_found'],
    [410, 'zstd', 'upstream_not_found'],
    [401, 'gzip, br', 'upstream_forbidden'],
    [403, 'br', 'upstream_forbidden'],
    [500, 'br', 'fetch_failed'],
  ] as const)('upstream %i with a %s body is still %s', async (status, coding, kind) => {
    serve(
      1,
      html(brotliCompressSync('<p>an error page</p>'), { 'content-encoding': coding }, status),
    );
    expect(await get(1)).toEqual({ ok: false, kind, upstreamStatus: status });
    expect(site.dialed).toEqual(dialedTo(1));
  });

  test('a redirect with a brotli body is still followed, its body never decoded', async () => {
    serve(1, (_request, response) => {
      const headers = { location: `http://${name(2)}/`, 'content-encoding': 'br' };
      response.writeHead(301, headers).end(brotliCompressSync('<p>Moved</p>'));
    });
    serve(2, html(PAGE));
    expect(await get(1)).toEqual({ ok: true, html: PAGE, upstreamStatus: 200 });
    expect(site.dialed).toEqual(dialedTo(1, 2));
  });

  test('the status is judged first, and at the end of the chain: a redirect to a 404 in plain text', async () => {
    serve(1, redirect(`http://${name(2)}/`, 301));
    serve(2, html('Not Found', { 'content-type': 'text/plain' }, 404));
    expect(await get(1)).toEqual({ ok: false, kind: 'upstream_not_found', upstreamStatus: 404 });
  });
});

describe('Criterion 7: a windows-1255 page, from the bytes on the wire to the extracted text', () => {
  const title = 'העיר העתיקה מתעוררת לחיים חדשים';
  const morning =
    'בעלי החנויות פותחים את התריסים, מסדרים את הסחורה על המדפים ומחכים לקונים הראשונים.';
  const families =
    'בשנים האחרונות חזרו לשכונה משפחות צעירות רבות, שיפצו בתים ישנים ונטעו עצים בחצרות.';
  const paragraphs = [
    `${morning} ${families}`,
    `${families} ${morning}`,
    morning,
    families,
    morning,
  ];
  const text = paragraphs.join('\n\n');
  const page = (meta: string) =>
    `<!doctype html><html lang="he" dir="rtl"><head>${meta}<title>${title}</title></head><body><article>` +
    `${paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join('')}</article></body></html>`;

  test('the fixture is windows-1255: one byte a letter, and not readable as UTF-8', () => {
    const bytes = windows1255(page(''));
    expect(bytes.length).toBe(page('').length);
    expect(new TextDecoder().decode(bytes)).not.toContain('העיר');
    expect(text.length).toBeGreaterThan(500);
  });

  test.each([
    ['text/html; charset=windows-1255', ''],
    ['text/html', '<meta charset="windows-1255">'],
    ['text/html', '<meta http-equiv="Content-Type" content="text/html; charset=windows-1255">'],
  ])('decodes to correct Hebrew, served as %j with %j', async (contentType, meta) => {
    serve(1, html(windows1255(page(meta)), { 'content-type': contentType }));
    const fetched = await get(1, '/ir/atika');
    expect(fetched).toEqual({ ok: true, html: page(meta), upstreamStatus: 200 });
    const extraction = fetched.ok && extractArticle(fetched.html, `http://${name(1)}/ir/atika`);
    expect(extraction).toEqual({ ok: true, title, text, truncated: false, chars: text.length });
  });
});
