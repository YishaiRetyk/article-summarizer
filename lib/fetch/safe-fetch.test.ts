import { createRequire } from 'node:module';
import type { RequestListener } from 'node:http';
import { brotliCompressSync, gzipSync, zstdCompressSync } from 'node:zlib';
import { beforeEach, describe, expect, test, vi } from 'vitest';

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
/** A clock a test moves by hand, and the deadlines started on it. */
function testClock() {
  let now = 0;
  const deadlines: Array<{ at: number; controller: AbortController }> = [];
  const started: number[] = [];
  return {
    started,
    startDeadline(ms: number) {
      started.push(ms);
      const controller = new AbortController();
      deadlines.push({ at: now + ms, controller });
      return controller.signal;
    },
    advance(ms: number) {
      now += ms;
      for (const { at, controller } of deadlines) {
        if (now >= at && !controller.signal.aborted) {
          controller.abort(new DOMException('The deadline has passed', 'TimeoutError'));
        }
      }
    },
  };
}
const PAGE = '<!doctype html><title>Page</title><p>שלום</p>';
const BLOCKED = { ok: false, kind: 'blocked_address' };

describe('Criterion 4: a local server and stubbed DNS', () => {
  test('a page arrives decoded, from the address its name resolved to, with the User-Agent of spec 6.5', async () => {
    serve(1, html(PAGE));
    expect(await get(1, '/article?id=7')).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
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
      expect(await get(1)).toEqual({
        ok: true,
        html: PAGE,
        upstreamStatus: 200,
        mediaType: 'text/html',
      });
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
    expect(await get(1)).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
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
    expect(await get(10)).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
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

  // Issue 15, item 17: this clock is the test's, not the runner's. Each hop's request moves it
  // on by 100 ms, so the 250 ms deadline falls during the third hop however slowly the runner
  // goes. A deadline started afresh for each hop would never fall, and the chain would go on.
  test('slower than the deadline, hops of 100 ms each: one deadline for the whole chain', async () => {
    const clock = testClock();
    for (let n = 10; n <= 17; n += 1) {
      const next = redirect(`http://${name(n + 1)}/`);
      serve(n, (request, response) => {
        clock.advance(100);
        next(request, response);
      });
    }
    const seams = { timeoutMs: 250, startDeadline: clock.startDeadline };
    expect(await get(10, '/', seams)).toEqual({ ok: false, kind: 'fetch_timeout' });
    // The dials stop where the time ran out, and each hop was dialed at its own name's address.
    expect(site.dialed).toEqual(dialedTo(10, 11, 12));
    expect(clock.started).toEqual([250]); // one deadline, for the whole chain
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
      expect(await get(1)).toEqual({
        ok: true,
        html: PAGE,
        upstreamStatus: 200,
        mediaType: type.includes('xhtml') ? 'application/xhtml+xml' : 'text/html',
      });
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
    expect(await get(1)).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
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
    expect(fetched).toEqual({
      ok: true,
      html: page(meta),
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
    const extraction = fetched.ok && extractArticle(fetched.html, `http://${name(1)}/ir/atika`);
    expect(extraction).toEqual({ ok: true, title, text, truncated: false, chars: text.length });
  });
});

describe('Issue 15: the status and the content type are judged before any body is decoded', () => {
  // undici's fetch builds its gzip decoder from this module object when a response's headers
  // reach it. A spy on it shows whether any body was ever headed for a decoder.
  const zlib = createRequire(import.meta.url)('node:zlib') as typeof import('node:zlib');
  const gunzips = vi.spyOn(zlib, 'createGunzip');
  const otherDecoders = [
    vi.spyOn(zlib, 'createBrotliDecompress'),
    vi.spyOn(zlib, 'createZstdDecompress'),
  ];
  beforeEach(() => [gunzips, ...otherDecoders].forEach((spy) => spy.mockClear()));

  test.each([
    ['item 6, combined with a comma', 'text/html; charset=utf-8, application/pdf'],
    ['two header lines', ['text/html', 'application/pdf']],
    ['the last valid one after an invalid one', 'text/html, application/pdf, nonsense'],
    ['after */*', 'text/html, */*, image/png'],
    ['no valid media type at all', 'html, text/'],
  ])(
    'a content type whose last valid media type is not HTML (%s) is not_html',
    async (_case, type: string | string[]) => {
      serve(1, (_request, response) => {
        response.setHeader('content-type', type); // a list is sent as one header line each
        response.end('%PDF-1.7');
      });
      expect(await get(1)).toEqual({ ok: false, kind: 'not_html', upstreamStatus: 200 });
    },
  );

  test.each([
    ['the last one is HTML', 'application/pdf, text/html'],
    ['*/* and invalid values are skipped', 'text/html, */*, nonsense'],
    ['a comma inside a quoted parameter splits nothing', 'text/html; note="a, application/pdf"'],
  ])(
    'a combined content type whose last valid media type is HTML (%s) is read',
    async (_case, type) => {
      serve(1, html(PAGE, { 'content-type': type }));
      expect(await get(1)).toEqual({
        ok: true,
        html: PAGE,
        upstreamStatus: 200,
        mediaType: 'text/html',
      });
    },
  );

  test('item 7: a gzip PDF whose first chunk arrives with its headers never reaches the decoder', async () => {
    const pdf = gzipSync(Buffer.alloc(64_000, '%PDF-1.7 '));
    let clientLeft = false;
    serve(1, (_request, response) => {
      response.writeHead(200, { 'content-type': 'application/pdf', 'content-encoding': 'gzip' });
      response.write(pdf.subarray(0, 1_000)); // in the same socket write as the headers
      response.on('close', () => void (clientLeft = true));
      setTimeout(() => clientLeft || response.end(pdf.subarray(1_000)), 1_500).unref();
    });
    expect(await get(1)).toEqual({ ok: false, kind: 'not_html', upstreamStatus: 200 });
    expect(gunzips).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(clientLeft).toBe(true));
  });

  test.each([
    [404, 'upstream_not_found'],
    [403, 'upstream_forbidden'],
    [500, 'fetch_failed'],
  ] as const)('item 7: a gzip body of a %i never reaches the decoder: %s', async (status, kind) => {
    serve(1, html(gzipSync('<p>an error page</p>'), { 'content-encoding': 'gzip' }, status));
    expect(await get(1)).toEqual({ ok: false, kind, upstreamStatus: status });
    expect(gunzips).not.toHaveBeenCalled();
  });

  test('item 7: neither does the gzip body of a redirect; the page it leads to is decoded', async () => {
    serve(1, (_request, response) => {
      const headers = { location: `http://${name(2)}/`, 'content-encoding': 'gzip' };
      response.writeHead(302, headers).end(gzipSync('<p>Moved</p>'));
    });
    serve(2, html(PAGE));
    expect(await get(1)).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
    expect(gunzips).not.toHaveBeenCalled();
    serve(3, html(gzipSync(PAGE), { 'content-encoding': 'gzip' }));
    expect(await get(3)).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
    expect(gunzips).toHaveBeenCalledTimes(1); // the spy sees a decoder when there is one
  });

  test.each([
    ['br', 'application/pdf', brotliCompressSync('%PDF-1.7')],
    ['zstd', 'application/pdf', zstdCompressSync('%PDF-1.7')],
    ['gzip, br', 'text/plain', brotliCompressSync(gzipSync('plain'))],
    ['br', 'text/html, application/json', brotliCompressSync('{}')],
  ])('item 3: a 200 in %s that is not HTML (%s) is not_html', async (coding, type, body) => {
    serve(1, html(body, { 'content-encoding': coding, 'content-type': type }));
    expect(await get(1)).toEqual({ ok: false, kind: 'not_html', upstreamStatus: 200 });
    for (const spy of [gunzips, ...otherDecoders]) expect(spy).not.toHaveBeenCalled();
  });

  test('a 200 that is not HTML is not_html whatever its Content-Length', async () => {
    serve(1, html('', { 'content-type': 'application/pdf', 'content-length': MAX_BODY_BYTES + 1 }));
    expect(await get(1)).toEqual({ ok: false, kind: 'not_html', upstreamStatus: 200 });
  });

  // gzip at level 0 stores the bytes as they are, so its encoded length is a little over the
  // decoded one: the Content-Length says over 2 MB of a body that decodes to exactly 2 MB.
  test('item 12: with a content encoding, only the decoded count decides, not Content-Length', async () => {
    const stored = (bytes: number) => gzipSync(Buffer.alloc(bytes, 'a'), { level: 0 });
    expect(stored(MAX_BODY_BYTES).length).toBeGreaterThan(MAX_BODY_BYTES);
    serve(1, html(stored(MAX_BODY_BYTES), { 'content-encoding': 'gzip' }));
    const whole = await get(1);
    expect(whole.ok && whole.html.length).toBe(MAX_BODY_BYTES);
    serve(2, html(stored(MAX_BODY_BYTES + 1), { 'content-encoding': 'gzip' }));
    expect(await get(2)).toEqual({ ok: false, kind: 'page_too_large', upstreamStatus: 200 });
  });

  test('item 12: without one, or with identity, the early reject on Content-Length stands', async () => {
    serve(1, html('', { 'content-length': MAX_BODY_BYTES + 1, 'content-encoding': 'identity' }));
    expect(await get(1)).toEqual({ ok: false, kind: 'page_too_large', upstreamStatus: 200 });
  });
});

describe('Issue 15, items 15 and 16: an XHTML page, from the bytes on the wire to the text', () => {
  const sentence = 'בעלי החנויות פותחים את התריסים ומחכים לקונים הראשונים של הבוקר.';
  const paragraphs = Array.from({ length: 4 }, (_, n) => `${n + 1}. ${sentence.repeat(130)}`);
  const page =
    '<?xml version="1.0" encoding="windows-1255"?>\n' +
    '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>העיר העתיקה</title></head><body>' +
    `<article>${paragraphs.map((text) => `<p><![CDATA[${text}]]></p>`).join('')}</article></body></html>`;

  test('decoded by its XML declaration, and its CDATA read as text', async () => {
    expect(paragraphs[0].length).toBeGreaterThan(8_000);
    serve(1, html(windows1255(page), { 'content-type': 'application/xhtml+xml' }));
    const fetched = await get(1, '/ir/atika');
    expect(fetched).toEqual({
      ok: true,
      html: page,
      upstreamStatus: 200,
      mediaType: 'application/xhtml+xml',
    });
    const url = `http://${name(1)}/ir/atika`;
    const extraction = fetched.ok && extractArticle(fetched.html, url, fetched.mediaType);
    const text = paragraphs.slice(0, 3).join('\n\n');
    expect(extraction).toEqual({
      ok: true,
      title: 'העיר העתיקה',
      text,
      truncated: true,
      chars: text.length,
    });
  });
});

describe('Review round 11 on #13: informational (1xx) responses before the final one', () => {
  /** Writes the bytes on the socket as they are: the informational responses, then the rest. */
  const onTheWire =
    (bytes: string): RequestListener =>
    (request) =>
      void request.socket.end(bytes);
  const hints = (status = '103 Early Hints') =>
    `HTTP/1.1 ${status}\r\nlink: </style.css>; rel=preload; as=style\r\n\r\n`;
  const final = (status: string, headers: Record<string, string | number>, body = '') =>
    `HTTP/1.1 ${status}\r\n${Object.entries({
      'content-length': Buffer.byteLength(body),
      ...headers,
    })
      .map(([name, value]) => `${name}: ${value}\r\n`)
      .join('')}connection: close\r\n\r\n${body}`;
  const HTML = { 'content-type': 'text/html' };

  test('a 103, then a 404: upstream_not_found', async () => {
    serve(1, onTheWire(hints() + final('404 Not Found', HTML, 'not found')));
    expect(await get(1)).toEqual({ ok: false, kind: 'upstream_not_found', upstreamStatus: 404 });
  });

  test('a 103, then a 200 page: the page is read', async () => {
    serve(1, onTheWire(hints() + final('200 OK', HTML, PAGE)));
    expect(await get(1)).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
  });

  test('a 103, then a redirect: followed, the next hop dialed at its own address', async () => {
    serve(1, onTheWire(hints() + final('302 Found', { location: `http://${name(2)}/` })));
    serve(2, onTheWire(hints() + final('200 OK', HTML, PAGE)));
    expect(await get(1)).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
    expect(site.dialed).toEqual(dialedTo(1, 2));
  });

  test('several 1xx in a row, then the final response', async () => {
    const informational = hints('102 Processing') + hints() + hints() + hints('199 Whatever');
    serve(1, onTheWire(informational + final('200 OK', HTML, PAGE)));
    expect(await get(1)).toEqual({
      ok: true,
      html: PAGE,
      upstreamStatus: 200,
      mediaType: 'text/html',
    });
  });

  test.each([
    ['a PDF', final('200 OK', { 'content-type': 'application/pdf' }, '%PDF-1.7'), 'not_html'],
    [
      'a Content-Length over 2 MB',
      final('200 OK', { ...HTML, 'content-length': MAX_BODY_BYTES + 1 }),
      'page_too_large',
    ],
    ['a 403', final('403 Forbidden', HTML, 'no'), 'upstream_forbidden'],
  ])('a 103, then %s: still refused on the final response', async (_case, response, kind) => {
    serve(1, onTheWire(hints() + response));
    const status = Number(response.slice(9, 12));
    expect(await get(1)).toEqual({ ok: false, kind, upstreamStatus: status });
  });

  // undici's HTTP/1 parser refuses these itself, before any handler sees them: an unasked-for
  // 100 Continue ("bad response") and a 101 Switching Protocols when no upgrade was asked for
  // ("bad upgrade"). safeFetch never sends Expect or Upgrade, so either is a broken response.
  test.each([
    ['100 Continue', hints('100 Continue')],
    [
      '101 Switching Protocols',
      'HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: upgrade\r\n\r\n',
    ],
  ])(
    'an unasked-for %s is a failed fetch, at once, and nothing reaches the caller',
    async (_case, first) => {
      serve(1, onTheWire(first + final('200 OK', HTML, PAGE)));
      expect(await get(1)).toEqual({ ok: false, kind: 'fetch_failed' });
      expect(site.dialed).toEqual(dialedTo(1));
    },
  );

  test('1xx responses and then no final one: the deadline still ends the fetch', async () => {
    serve(1, (request) => void request.socket.write(hints() + hints()));
    expect(await get(1, '/', { timeoutMs: 250 })).toEqual({ ok: false, kind: 'fetch_timeout' });
    expect(site.dialed).toEqual(dialedTo(1));
  });
});
