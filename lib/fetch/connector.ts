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
 *    and AAAA record and fails if its classifier calls one of them unsafe.
 * 3. Every record must also pass `isPublicAddress`, which closes what that classifier leaves
 *    open.
 * 4. The socket is opened to the first validated record, passed on as an IP literal. Nothing
 *    resolves the name again, so the address validated is the address dialed.
 *
 * `openSocket` is undici's own connector unless a test replaces it. It only ever sees step 4.
 */
export function createPinnedConnector(openSocket: Connector = buildConnector({})): Connector {
  const lookup = createGuardedLookup();
  const refusal = (host: string) =>
    // The library's own error for an unsafe host, so that one code covers its refusals and ours.
    new GuardedFetchError(GuardedFetchErrorCode.HOSTNAME_UNSAFE, `Not a public address: ${host}`, {
      hostname: host,
    });

  return function pinnedConnect(options, callback) {
    const host = options.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) !== 0) return callback(refusal(host), null);

    lookup(host, { all: true }, (error, addresses) => {
      if (error) return callback(error, null);
      const records = Array.isArray(addresses) ? addresses : [];
      if (records.length === 0 || !records.every((record) => isPublicAddress(record.address))) {
        return callback(refusal(host), null);
      }
      // TLS still checks the certificate against the name: `servername` carries it.
      const servername = options.servername ?? host;
      openSocket({ ...options, hostname: records[0].address, servername }, callback);
    });
  };
}
