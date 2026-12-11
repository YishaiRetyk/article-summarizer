import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildConnector } from 'undici';
import type { Connector } from '../connector';

/**
 * The local server of the `safeFetch` tests, and the one seam that lets a guarded fetch reach
 * it.
 *
 * The server listens on loopback, which the guard refuses, as it must. So a test gives a
 * public-looking name a public-looking address in the stub nameserver, and passes `openSocket`
 * below to `createSafeFetch`. The guard resolves the name and validates every record as in
 * production; only then is `openSocket` called, with the validated address as an IP literal.
 * It writes that address down in `dialed` and connects to this server instead.
 *
 * What that bypasses: the route to the validated address, and its port (the server has
 * whichever port was free). What it does not: the URL rules, the library's preflight, the
 * refusal of IP-literal hosts, the validation of every DNS record, and the choice of the
 * address to dial, which all happen before `openSocket` is called and are asserted through
 * `dialed`. A host the guard refuses never reaches `openSocket`, so `dialed` stays empty.
 */

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

export type LocalSite = {
  /** Every address the guard asked a socket for, as `address:port`, oldest first. */
  dialed: string[];
  /** Every request the server received, oldest first. */
  requests: Array<{ host: string; path: string; headers: IncomingHttpHeaders }>;
  openSocket: Connector;
  /** Serves the requests whose `Host` header is `host`. */
  on(host: string, handler: Handler): void;
  /** Forgets the handlers, the dials and the requests. */
  reset(): void;
  stop(): Promise<void>;
};

export async function startLocalSite(): Promise<LocalSite> {
  const handlers = new Map<string, Handler>();
  const dialed: string[] = [];
  const requests: LocalSite['requests'] = [];

  const server = createServer((request, response) => {
    const host = request.headers.host ?? '';
    requests.push({ host, path: request.url ?? '', headers: request.headers });
    const handler = handlers.get(host);
    if (handler) {
      handler(request, response);
    } else {
      response.writeHead(500).end(`no handler for ${host}`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  const connect = buildConnector({});
  const openSocket: Connector = (options, callback) => {
    const defaultPort = options.protocol === 'https:' ? '443' : '80';
    dialed.push(`${options.hostname}:${options.port || defaultPort}`);
    connect({ ...options, hostname: '127.0.0.1', port: String(port) }, callback);
  };

  return {
    dialed,
    requests,
    openSocket,
    on(host, handler) {
      handlers.set(host, handler);
    },
    reset() {
      handlers.clear();
      dialed.length = 0;
      requests.length = 0;
    },
    async stop() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** A page long enough to be an article, for the tests that only need a page to arrive. */
export function page(body: string): string {
  return `<!doctype html><html><head><title>Test page</title></head><body>${body}</body></html>`;
}
