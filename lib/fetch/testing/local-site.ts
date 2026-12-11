import { createServer, type OutgoingHttpHeaders, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildConnector } from 'undici';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import type { Connector } from '../connector';

/**
 * The local server of the `safeFetch` tests, and the one seam that lets a guarded fetch reach
 * it. The server is on loopback, which the guard refuses, as it must. So a test gives a
 * public-looking name a public-looking address in the stubbed DNS, and builds `safeFetch` with
 * `openSocket` below. The guard resolves the name and validates every record as in production;
 * only then does it call `openSocket`, with the validated address as an IP literal.
 * `openSocket` writes that address down in `dialed` and connects to this server instead.
 *
 * What that bypasses: the route to the validated address, and its port (the server has
 * whichever port was free). What it does not: the URL rules, the library's check of the name,
 * the refusal of IP-literal hosts, the validation of every DNS record and the choice of the
 * address to dial. Those run before `openSocket`. A host the guard refuses never reaches it,
 * so `dialed` stays empty.
 */
export type LocalSite = {
  /** Every address the guard asked a socket for, as `address:port`, oldest first. */
  dialed: string[];
  /** Every request the server received, oldest first. */
  requests: Array<{ path: string; headers: Record<string, string | string[] | undefined> }>;
  openSocket: Connector;
  /** Serves the requests whose `Host` header is `host`. */
  on(host: string, handler: RequestListener): void;
};

/** Starts the server for a test file, with no handlers before each test. */
export function localSite(): LocalSite {
  const handlers = new Map<string, RequestListener>();
  const dialed: string[] = [];
  const requests: LocalSite['requests'] = [];
  const server = createServer((request, response) => {
    requests.push({ path: request.url ?? '', headers: request.headers });
    const handler = handlers.get(request.headers.host ?? '');
    if (handler) handler(request, response);
    else response.writeHead(500).end();
  });
  const connect = buildConnector({});

  beforeAll(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)));
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  beforeEach(() => {
    handlers.clear();
    dialed.length = 0;
    requests.length = 0;
  });

  return {
    dialed,
    requests,
    openSocket(options, callback) {
      dialed.push(`${options.hostname}:${options.port || 80}`);
      const { port } = server.address() as AddressInfo;
      connect({ ...options, hostname: '127.0.0.1', port: String(port) }, callback);
    },
    on: (host, handler) => void handlers.set(host, handler),
  };
}

/** A handler that answers with HTML. */
export function html(body: string | Uint8Array, headers: OutgoingHttpHeaders = {}, status = 200) {
  const withType = { 'content-type': 'text/html; charset=utf-8', ...headers };
  return ((_request, response) =>
    void response.writeHead(status, withType).end(body)) as RequestListener;
}

/** A handler that redirects, and sets a cookie that must not travel on. */
export function redirect(location: string, status = 302): RequestListener {
  return (_request, response) => {
    response.writeHead(status, { location, 'set-cookie': 'session=1' }).end();
  };
}
