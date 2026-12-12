import 'server-only';

import {
  guardedFetch,
  GuardedFetchErrorCode,
  HostnameUnsafeSubReason,
  isGuardedFetchError,
  type UrlBlockedEvent,
} from 'guarded-fetch';
import { Agent, type Dispatcher } from 'undici';
import { countCharacters } from '../characters';
import { FETCH_TIMEOUT_MS, MAX_BODY_BYTES, MAX_REDIRECT_HOPS, MAX_URL_CHARS } from '../limits';
import { validateUrl } from '../url/url-rules';
import { decodeHtml } from './charset';
import { createPinnedConnector, type Connector } from './connector';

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

/** The fetch of spec 6.5: from a URL to the page's HTML. It never throws. */
export type SafeFetch = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;

/**
 * What a test may replace. Neither is read from a request or from the environment, and the
 * route cannot set them: it calls `safeFetch` at the end of this file, built with neither.
 *
 * `openSocket` opens the connection once the guard has let a host through, and is handed the
 * validated address as an IP literal. Everything that refuses a host has run by then and cannot
 * be reached through it; testing/local-site.ts says what the tests' one bypasses.
 * `timeoutMs` shortens the deadline, so a test of it does not take ten seconds.
 */
export type SafeFetchSeams = { openSocket?: Connector; timeoutMs?: number };

const HTML_TYPES = ['text/html', 'application/xhtml+xml'];
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

export function createSafeFetch(seams: SafeFetchSeams = {}): SafeFetch {
  const timeoutMs = seams.timeoutMs ?? FETCH_TIMEOUT_MS;

  return async function safeFetch(url, { appUrl, signal }) {
    // One deadline for the whole chain: every hop and the body.
    const deadline = AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]);
    const headers = {
      'user-agent': `Mozilla/5.0 (compatible; ArticleSummarizer/1.0; +${appUrl})`,
      accept: HTML_TYPES.join(', '),
    };

    let target = url;
    for (let hop = 0; ; hop += 1) {
      if (deadline.aborted) return { ok: false, kind: 'fetch_timeout' };

      // The URL rules of spec 6.3, on the first URL and on every redirect target. `invalid_url`
      // is the door's answer to what a visitor typed; for a target it is a failed fetch.
      const validated = validateUrl(target);
      if (!validated.ok) {
        const kind = validated.code === 'blocked_address' ? 'blocked_address' : 'fetch_failed';
        return { ok: false, kind };
      }

      // One dispatcher for one hop, destroyed with it. So every hop is resolved, validated and
      // dialed afresh, no connection outlives the call, and undici cannot dial again on its own
      // for a response dropped here, which it otherwise does. Its connector opens no socket once
      // the deadline has fired, even for a lookup that returns after it.
      const connect = createPinnedConnector(seams.openSocket, deadline);
      const dispatcher = new Agent({ connect });
      try {
        const fetched = await throughTheGuard(validated.url, dispatcher, headers, deadline);
        if (!fetched.ok) {
          // A refusal stands; any other failure after the deadline is the deadline's.
          const timedOut = fetched.kind !== 'blocked_address' && deadline.aborted;
          return { ok: false, kind: timedOut ? 'fetch_timeout' : fetched.kind };
        }
        const { response, encodingBlocked } = fetched;
        if (!REDIRECT_STATUSES.includes(response.status)) {
          return await readPage(response, deadline, encodingBlocked);
        }

        // Redirects are followed by hand, so that each target passes the URL rules above. A
        // sixth hop, or a redirect that names no target, ends the fetch. So does a target over
        // 2,048 characters, as sent or as resolved: parsing can shorten it (`/../`), so the
        // length is judged before the parser rewrites it, and again after.
        const location = response.headers.get('location');
        await discard(response);
        const resolved =
          location !== null && URL.canParse(location, validated.url)
            ? new URL(location, validated.url).href
            : null;
        if (
          hop === MAX_REDIRECT_HOPS ||
          location === null ||
          resolved === null ||
          countCharacters(location) > MAX_URL_CHARS ||
          countCharacters(resolved) > MAX_URL_CHARS
        ) {
          return { ok: false, kind: 'fetch_failed', upstreamStatus: response.status };
        }
        target = resolved;
      } finally {
        await dispatcher.destroy().catch(() => {});
      }
    }
  };
}

/**
 * One request through the guard, with automatic redirects off.
 *
 * The guard refuses a response in a blocked encoding as soon as its headers arrive, before any
 * body is decoded, and its error does not say what the status was. So the status and the
 * `Location` are written down beneath the guard, as the headers arrive, and a refused response
 * comes back as one with that status and no body: a 404 in brotli is still a 404, and a redirect
 * in brotli is still followed. `readPage` turns a 2xx among them into a failed fetch.
 */
async function throughTheGuard(
  url: URL,
  agent: Agent,
  headers: Record<string, string>,
  deadline: AbortSignal,
): Promise<
  | { ok: true; response: Response; encodingBlocked: boolean }
  | { ok: false; kind: SafeFetchFailureKind }
> {
  let blocked: UrlBlockedEvent | undefined;
  const seen: ResponseStart = {};
  try {
    const response = await guardedFetch(url, {
      dispatcher: agent.compose(writeDownResponseStart(seen)),
      redirect: 'manual',
      // Brotli by spec 6.5. zstd too: undici would decode it although it was never asked for.
      blockedEncodings: ['br', 'zstd'],
      // The library also times each call at its default of 10 s; this is the chain's deadline.
      signal: deadline,
      headers,
      credentials: 'omit',
      onUrlBlocked: (event) => void (blocked = event),
    });
    return { ok: true, response, encodingBlocked: false };
  } catch (error) {
    const encodingBlocked =
      isGuardedFetchError(error) &&
      error.code === GuardedFetchErrorCode.RESPONSE_ENCODING_NOT_ALLOWED;
    if (encodingBlocked && seen.status !== undefined && seen.status >= 200 && seen.status <= 599) {
      const location: Record<string, string> =
        seen.location === undefined ? {} : { location: seen.location };
      const response = new Response(null, { status: seen.status, headers: location });
      return { ok: true, response, encodingBlocked };
    }
    return { ok: false, kind: kindOfError(error, blocked) };
  }
}

type ResponseStart = { status?: number; location?: string };

/** An undici interceptor that writes down a response's status and `Location`, and passes on. */
function writeDownResponseStart(seen: ResponseStart): Dispatcher.DispatcherComposeInterceptor {
  return (dispatch) => (options, handler) =>
    dispatch(options, {
      onRequestStart: (...args) => handler.onRequestStart?.(...args),
      onRequestUpgrade: (...args) => handler.onRequestUpgrade?.(...args),
      onResponseStart(controller, statusCode, responseHeaders, statusMessage) {
        const location = responseHeaders.location;
        seen.status = statusCode;
        seen.location = typeof location === 'string' ? location : undefined;
        return handler.onResponseStart?.(controller, statusCode, responseHeaders, statusMessage);
      },
      onResponseData: (...args) => handler.onResponseData?.(...args),
      onResponseEnd: (...args) => handler.onResponseEnd?.(...args),
      onResponseError: (...args) => handler.onResponseError?.(...args),
    });
}

/**
 * Maps what the guard threw. The library answers a name that does not resolve with the same
 * code as an unsafe one; the event it reports first tells them apart.
 */
function kindOfError(error: unknown, blocked: UrlBlockedEvent | undefined): SafeFetchFailureKind {
  if (!isGuardedFetchError(error)) return 'fetch_failed';
  if (error.code === GuardedFetchErrorCode.TIMEOUT) return 'fetch_timeout';
  // A refused connection, a broken response, a blocked encoding with no status written down.
  if (error.code !== GuardedFetchErrorCode.HOSTNAME_UNSAFE) return 'fetch_failed';
  const unresolved = blocked?.subReason === HostnameUnsafeSubReason.DNS_RESOLUTION_FAILED;
  return unresolved ? 'fetch_failed' : 'blocked_address';
}

/**
 * Judges the final response by its headers, and only then reads its body. The status is judged
 * first; a response whose encoding the guard refused gets no further than that.
 */
async function readPage(
  response: Response,
  deadline: AbortSignal,
  encodingBlocked: boolean,
): Promise<SafeFetchResult> {
  const upstreamStatus = response.status;
  const refuse = async (kind: SafeFetchFailureKind): Promise<SafeFetchResult> => {
    await discard(response);
    return { ok: false, kind, upstreamStatus };
  };

  if (upstreamStatus === 404 || upstreamStatus === 410) return refuse('upstream_not_found');
  if (upstreamStatus === 401 || upstreamStatus === 403) return refuse('upstream_forbidden');
  if (!response.ok || encodingBlocked) return refuse('fetch_failed');

  const contentType = response.headers.get('content-type');
  const mediaType = (contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (!HTML_TYPES.includes(mediaType)) return refuse('not_html');

  // The early reject. For a compressed body this is the compressed length, so the count in
  // `readBody` still decides.
  if (Number(response.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return refuse('page_too_large');
  }

  try {
    const bytes = await readBody(response);
    if (bytes === null) return { ok: false, kind: 'page_too_large', upstreamStatus };
    return { ok: true, html: decodeHtml(bytes, contentType), upstreamStatus };
  } catch {
    return { ok: false, kind: deadline.aborted ? 'fetch_timeout' : 'fetch_failed', upstreamStatus };
  }
}

/**
 * Reads the decoded body as bytes, or returns null once it passes 2 MB. Spec 6.5 names
 * `guardedFetchText` for this cap, but it decodes as UTF-8 whatever the page's charset, so the
 * bytes are counted here. The deadline reaches this read through the fetch's signal.
 */
async function readBody(response: Response): Promise<Uint8Array | null> {
  if (response.body === null) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let received = 0;
  for await (const chunk of response.body) {
    received += chunk.byteLength;
    // Leaving the loop cancels the stream.
    if (received > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Drops a response whose body is not wanted. */
async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

/** The `safeFetch` the route calls. It has no seam: the guard is whole. */
export const safeFetch: SafeFetch = createSafeFetch();
