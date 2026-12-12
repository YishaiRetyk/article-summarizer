/**
 * Identity, as spec 10.3. The POST bodies carry the browser's PostHog ids; their shape is checked
 * and, when it holds, they become the events' distinct id and `$session_id`. Otherwise (curl, a
 * blocked script, a submit before the script loaded) the request proceeds unchanged and its events
 * use `server:<request_id>` with `has_browser_id: false`. The ids are untrusted input: they are
 * used for nothing but the events, never for limits or security. So is `isProof` (spec 18 item 9).
 */

export type Identity = {
  distinctId: string;
  hasBrowserId: boolean;
  /** The browser's session id, when it sent one of the right shape. */
  sessionId?: string;
  /** The proof run's label: true only when the body said `isProof: true`. */
  isProof: boolean;
};

/** posthog-js makes its anonymous distinct id and its session id as UUIDs (version 7). */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const idOrNull = (value: unknown): string | null =>
  typeof value === 'string' && ID.test(value) ? value.toLowerCase() : null;

/** The identity of a request whose body was not read. */
export function serverIdentity(requestId: string): Identity {
  return { distinctId: `server:${requestId}`, hasBrowserId: false, isProof: false };
}

/** The identity from a parsed request body. Never refuses anything. */
export function identityFrom(body: Record<string, unknown>, requestId: string): Identity {
  const distinctId = idOrNull(body.distinctId);
  const sessionId = idOrNull(body.sessionId);
  const identity: Identity = distinctId
    ? { distinctId, hasBrowserId: true, isProof: false }
    : serverIdentity(requestId);
  if (sessionId) identity.sessionId = sessionId;
  identity.isProof = body.isProof === true;
  return identity;
}
