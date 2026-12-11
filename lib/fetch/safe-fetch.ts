import 'server-only';

import {
  guardedFetch,
  GuardedFetchErrorCode,
  HostnameUnsafeSubReason,
  isGuardedFetchError,
  type UrlBlockedEvent,
} from 'guarded-fetch';
import { Agent } from 'undici';
import { FETCH_TIMEOUT_MS, MAX_BODY_BYTES, MAX_REDIRECT_HOPS } from '../limits';
import { validateUrl } from '../url/url-rules';
import { decodeHtml } from './charset';
import { createPinnedConnector, type Connector } from './connector';

/**
 * `safeFetch`: the fetch of spec 6.5. It turns a URL into the page's HTML without giving the
 * route a way into a private network, and never throws.
 */

/** Each kind is the code of spec 6.11 it is answered with, letter for letter. */
export type SafeFetchFailureKind =
  | 'blocked_address'
  | 'fetch_timeout'
  | 'upstream_not_found'
  | 'upstream_forbidden'
  | 'fetch_failed'
  | 'page_too_large'
  | 'not_html';

export type SafeFetchResult =
  | { ok: true; html: string; upstreamStatus: number }
  | { ok: false; kind: SafeFetchFailureKind; upstreamStatus?: number };

export type SafeFetchOptions = {
  /** The app's own URL, for the User-Agent. */
  appUrl: string;
  /** The route's deadline. When it fires the result is `fetch_timeout`. */
  signal: AbortSignal;
};

export type SafeFetch = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;

/**
 * What a test may replace. Neither is read from a request or from the environment, and the
 * route has no way to set them: it calls `safeFetch` below, which is built with neither.
 *
 * `openSocket` opens the connection once the guard has let a host through, and is handed the
 * validated address as an IP literal. The tests' one writes that address down and connects to a
 * server on loopback instead. It replaces the route to the address and nothing before it: the
 * URL rules, the library's check of the name, the refusal of IP-literal hosts and the
 * validation of every DNS record have all run by then, and none of them can be reached, let
 * alone switched off, through it.
 *
 * `timeoutMs` shortens the deadline so a test of it does not take ten seconds.
 */
export type SafeFetchSeams = {
  openSocket?: Connector;
  timeoutMs?: number;
};

const HTML_TYPES = ['text/html', 'application/xhtml+xml'];
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

export function createSafeFetch(seams: SafeFetchSeams = {}): SafeFetch {
  const timeoutMs = seams.timeoutMs ?? FETCH_TIMEOUT_MS;
  // Every connection goes through the pinned connector; see ./connector.ts.
  const connect = createPinnedConnector(seams.openSocket);

  return async function safeFetch(url, { appUrl, signal }) {
    // One deadline for the whole chain: every hop and the body.
    const deadline = AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]);
    const endsAt = Date.now() + timeoutMs;
    const headers = {
      'user-agent': `Mozilla/5.0 (compatible; ArticleSummarizer/1.0; +${appUrl})`,
      accept: HTML_TYPES.join(', '),
    };

    let target = url;
    for (let hop = 0; ; hop += 1) {
      if (deadline.aborted) return { ok: false, kind: 'fetch_timeout' };

      // The URL rules of spec 6.3, on the first URL and on every redirect target.
      const validated = validateUrl(target);
      if (!validated.ok) {
        const kind = validated.code === 'blocked_address' ? 'blocked_address' : 'fetch_failed';
        return { ok: false, kind };
      }

      // One dispatcher for one hop, destroyed with it. So every hop is resolved, validated and
      // dialed afresh, no connection outlives the call, and undici cannot dial again on its own
      // for a response this code has dropped.
      const dispatcher = new Agent({ connect });
      try {
        const fetched = await throughTheGuard(validated.url, {
          dispatcher,
          headers,
          deadline,
          endsAt,
        });
        if (!fetched.ok) {
          // A refusal stands; any other failure after the deadline is the deadline's.
          const timedOut = fetched.kind !== 'blocked_address' && deadline.aborted;
          return { ok: false, kind: timedOut ? 'fetch_timeout' : fetched.kind };
        }

        const { response } = fetched;
        if (!REDIRECT_STATUSES.includes(response.status)) return await readPage(response, deadline);

        // Redirects are followed by hand, so that each target passes the URL rules above.
        const location = response.headers.get('location');
        await discard(response);
        const next =
          hop < MAX_REDIRECT_HOPS && location !== null ? resolve(location, validated.url) : null;
        if (next === null)
          return { ok: false, kind: 'fetch_failed', upstreamStatus: response.status };
        target = next;
      } finally {
        await dispatcher.destroy().catch(() => {});
      }
    }
  };
}

/** One request through the guard, with automatic redirects off. */
async function throughTheGuard(
  url: URL,
  hop: {
    dispatcher: Agent;
    headers: Record<string, string>;
    deadline: AbortSignal;
    endsAt: number;
  },
): Promise<{ ok: true; response: Response } | { ok: false; kind: SafeFetchFailureKind }> {
  let blocked: UrlBlockedEvent | undefined;
  try {
    const response = await guardedFetch(url, {
      dispatcher: hop.dispatcher,
      redirect: 'manual',
      blockedEncodings: ['br'],
      timeoutMs: Math.max(1, hop.endsAt - Date.now()),
      signal: hop.deadline,
      headers: hop.headers,
      credentials: 'omit',
      onUrlBlocked: (event) => {
        blocked = event;
      },
    });
    return { ok: true, response };
  } catch (error) {
    return { ok: false, kind: kindOfError(error, blocked) };
  }
}

/**
 * Maps what the guard threw. The library answers a name that does not resolve with the same
 * code as an unsafe one; the event it reports first tells them apart.
 */
function kindOfError(error: unknown, blocked: UrlBlockedEvent | undefined): SafeFetchFailureKind {
  if (!isGuardedFetchError(error)) return 'fetch_failed';
  switch (error.code) {
    case GuardedFetchErrorCode.TIMEOUT:
      return 'fetch_timeout';
    case GuardedFetchErrorCode.HOSTNAME_UNSAFE:
      return blocked?.subReason === HostnameUnsafeSubReason.DNS_RESOLUTION_FAILED
        ? 'fetch_failed'
        : 'blocked_address';
    case GuardedFetchErrorCode.PROTOCOL_NOT_ALLOWED:
    case GuardedFetchErrorCode.HOST_NOT_ALLOWED:
    case GuardedFetchErrorCode.REDIRECT_TO_UNSAFE_HOST:
      return 'blocked_address';
    default:
      // Brotli (`response_encoding_not_allowed`), a refused connection, a broken response.
      return 'fetch_failed';
  }
}

function resolve(location: string, base: URL): string | null {
  try {
    return new URL(location, base).href;
  } catch {
    return null;
  }
}

/** Judges the final response by its headers, and only then reads its body. */
async function readPage(response: Response, deadline: AbortSignal): Promise<SafeFetchResult> {
  const upstreamStatus = response.status;
  const refuse = async (kind: SafeFetchFailureKind): Promise<SafeFetchResult> => {
    await discard(response);
    return { ok: false, kind, upstreamStatus };
  };

  if (upstreamStatus === 404 || upstreamStatus === 410) return refuse('upstream_not_found');
  if (upstreamStatus === 401 || upstreamStatus === 403) return refuse('upstream_forbidden');
  if (!response.ok) return refuse('fetch_failed');

  const contentType = response.headers.get('content-type');
  const mediaType = (contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (!HTML_TYPES.includes(mediaType)) return refuse('not_html');

  // With a compressed body this is the compressed length, so the count below still decides.
  const declaredLength = Number(response.headers.get('content-length') ?? '0');
  if (declaredLength > MAX_BODY_BYTES) return refuse('page_too_large');

  let bytes: Uint8Array | null;
  try {
    bytes = await readBody(response);
  } catch {
    return { ok: false, kind: deadline.aborted ? 'fetch_timeout' : 'fetch_failed', upstreamStatus };
  }
  if (bytes === null) return { ok: false, kind: 'page_too_large', upstreamStatus };
  return { ok: true, html: decodeHtml(bytes, contentType), upstreamStatus };
}

/**
 * Reads the decoded body as bytes, or returns null once it passes 2 MB. `guardedFetchText`
 * would cap it too, but decodes as UTF-8 whatever the page's charset, so the count is done
 * here. The deadline reaches this read through the signal the response was fetched with.
 */
async function readBody(response: Response): Promise<Uint8Array | null> {
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Drops a response whose body is not wanted. */
async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

/** The `safeFetch` the route calls. It has no seam: the guard is whole. */
export const safeFetch: SafeFetch = createSafeFetch();
