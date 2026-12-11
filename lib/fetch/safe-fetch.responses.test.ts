import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createSafeFetch, type SafeFetch } from './safe-fetch';
import { page, startLocalSite, type LocalSite } from './testing/local-site';
import { startStubNameserver, type StubNameserver } from './testing/stub-nameserver';

// Criterion 5: a content type that is not HTML is refused before the body is read, and the
// upstream statuses map to the codes of spec 6.11.

const ADDRESS = '93.184.216.34';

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
  nameserver.set('site.example.test', { a: [ADDRESS] });
  safeFetch = createSafeFetch({ openSocket: site.openSocket });
});

describe('a content type that is not HTML is refused before the body is read', () => {
  test.each([
    ['a PDF', 'application/pdf'],
    ['JSON', 'application/json'],
    ['plain text', 'text/plain; charset=utf-8'],
    ['an image', 'image/png'],
    ['XML that is not XHTML', 'application/xml'],
    ['a feed', 'application/rss+xml'],
    ['a download', 'application/octet-stream'],
    ['a type that only starts like HTML', 'text/html-sandboxed'],
    ['a type that only contains HTML', 'application/x-text/html'],
    ['no Content-Type at all', undefined],
  ])('%s', async (_case, contentType) => {
    // The server sends the headers and holds the whole body back. safeFetch must answer anyway:
    // it cannot have read a body that was never sent. Then the server sees the client go.
    let bytesOfBodySent = 0;
    let clientWentAway = false;
    site.on('site.example.test', (_request, response) => {
      response.writeHead(200, contentType === undefined ? {} : { 'content-type': contentType });
      response.flushHeaders();
      response.on('close', () => {
        clientWentAway = true;
      });
      setTimeout(() => {
        if (!clientWentAway) {
          const body = '%PDF-1.7 the body, sent only to a client that waited for it';
          bytesOfBodySent += body.length;
          response.end(body);
        }
      }, 2_000).unref();
    });

    const result = await safeFetch('http://site.example.test/file', options());

    expect(result).toEqual({ ok: false, kind: 'not_html', upstreamStatus: 200 });
    expect(bytesOfBodySent).toBe(0);
    await vi.waitFor(() => expect(clientWentAway).toBe(true));
    expect(bytesOfBodySent).toBe(0);
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test.each([
    'text/html',
    'text/html; charset=utf-8',
    'TEXT/HTML;charset=UTF-8',
    ' text/html ; charset=utf-8',
    'application/xhtml+xml',
    'application/xhtml+xml; charset=utf-8',
  ])('but %j is read', async (contentType) => {
    site.on('site.example.test', (_request, response) => {
      response.writeHead(200, { 'content-type': contentType }).end(page('<p>read</p>'));
    });

    const result = await safeFetch('http://site.example.test/', options());

    expect(result).toEqual({ ok: true, html: page('<p>read</p>'), upstreamStatus: 200 });
  });
});

describe('an upstream status maps to a code of spec 6.11', () => {
  test.each([
    [401, 'upstream_forbidden'],
    [403, 'upstream_forbidden'],
    [404, 'upstream_not_found'],
    [410, 'upstream_not_found'],
    [400, 'fetch_failed'],
    [402, 'fetch_failed'],
    [405, 'fetch_failed'],
    [429, 'fetch_failed'],
    [451, 'fetch_failed'],
    [500, 'fetch_failed'],
    [502, 'fetch_failed'],
    [503, 'fetch_failed'],
    [304, 'fetch_failed'],
    [300, 'fetch_failed'],
  ])('%i is %s', async (status, kind) => {
    site.on('site.example.test', (_request, response) => {
      response.writeHead(status, { 'content-type': 'text/html' }).end(page('<p>an error page</p>'));
    });

    const result = await safeFetch('http://site.example.test/', options());

    expect(result).toEqual({ ok: false, kind, upstreamStatus: status });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test('the status is judged before the content type: a 404 served as plain text is not found', async () => {
    site.on('site.example.test', (_request, response) => {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found');
    });

    const result = await safeFetch('http://site.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'upstream_not_found', upstreamStatus: 404 });
  });

  test('the status at the end of a redirect chain is the one that counts', async () => {
    nameserver.set('gone.example.test', { a: ['93.184.216.35'] });
    site.on('site.example.test', (_request, response) => {
      response.writeHead(301, { location: 'http://gone.example.test/' }).end();
    });
    site.on('gone.example.test', (_request, response) => {
      response.writeHead(410, { 'content-type': 'text/html' }).end(page('<p>gone</p>'));
    });

    const result = await safeFetch('http://site.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'upstream_not_found', upstreamStatus: 410 });
    expect(site.dialed).toEqual([`${ADDRESS}:80`, '93.184.216.35:80']);
  });

  test.each([200, 203])('%i with HTML is a page', async (status) => {
    site.on('site.example.test', (_request, response) => {
      response.writeHead(status, { 'content-type': 'text/html' }).end(page('<p>fine</p>'));
    });

    const result = await safeFetch('http://site.example.test/', options());

    expect(result).toEqual({ ok: true, html: page('<p>fine</p>'), upstreamStatus: status });
  });
});

describe('a connection that fails is a failed fetch', () => {
  test('the server hangs up without answering', async () => {
    site.on('site.example.test', (request) => {
      request.socket.destroy();
    });

    const result = await safeFetch('http://site.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'fetch_failed' });
    expect(site.dialed).toEqual([`${ADDRESS}:80`]);
  });

  test('the server hangs up in the middle of the body', async () => {
    site.on('site.example.test', (request, response) => {
      response.writeHead(200, { 'content-type': 'text/html', 'content-length': 10_000 });
      response.write('<!doctype html><p>cut off');
      setTimeout(() => request.socket.destroy(), 50);
    });

    const result = await safeFetch('http://site.example.test/', options());

    expect(result).toEqual({ ok: false, kind: 'fetch_failed', upstreamStatus: 200 });
  });
});
