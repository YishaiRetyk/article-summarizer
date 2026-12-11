import 'server-only';

import { isIP } from 'node:net';
import { createGuardedLookup, GuardedFetchError, GuardedFetchErrorCode } from 'guarded-fetch';
import { buildConnector } from 'undici';
import { isPublicAddress } from './addresses';

/** How undici asks for a connection, and how it is answered. */
export type Connector = buildConnector.connector;

/**
 * The connector behind `safeFetch`: it decides which address a socket is opened to.
 *
 * 1. A host that is already an IP literal is refused. The URL rules refuse every IP literal
 *    before this; here nothing can skip them.
 * 2. A name is resolved and validated by `guarded-fetch`'s own lookup, which asks for every A
 *    and AAAA record and fails if one of them is unsafe by its classifier.
 * 3. Every record must also pass `isPublicAddress`, which closes what that classifier leaves
 *    open.
 * 4. The socket is opened to the first validated record, passed on as an IP literal. Nothing
 *    resolves the name again, so the address validated is the address dialed.
 *
 * `openSocket` is undici's own connector unless a test replaces it. It only ever sees step 4.
 */
export function createPinnedConnector(openSocket: Connector = buildConnector({})): Connector {
  const lookup = createGuardedLookup();

  return function pinnedConnect(options, callback) {
    const host = options.hostname.replace(/^\[/, '').replace(/\]$/, '');
    if (isIP(host) !== 0) {
      callback(refusal(host), null);
      return;
    }

    lookup(host, { all: true }, (error, addresses) => {
      if (error) {
        callback(error, null);
        return;
      }
      const records = Array.isArray(addresses) ? addresses : [];
      const [first] = records;
      if (first === undefined || !records.every((record) => isPublicAddress(record.address))) {
        callback(refusal(host), null);
        return;
      }
      // TLS still checks the certificate against the name: `servername` carries it.
      openSocket(
        { ...options, hostname: first.address, servername: options.servername ?? host },
        callback,
      );
    });
  };
}

/** The library's own error for an unsafe host, so its callers and ours read one code. */
function refusal(host: string): GuardedFetchError {
  return new GuardedFetchError(
    GuardedFetchErrorCode.HOSTNAME_UNSAFE,
    `Refusing to connect to "${host}": not a public address.`,
    { hostname: host },
  );
}
