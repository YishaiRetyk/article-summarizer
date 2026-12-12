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
import { extractMediaType } from './content-type';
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

/** The two media types that are read; XHTML is extracted with its CDATA as text (spec 6.6). */
export type HtmlMediaType = 'text/html' | 'application/xhtml+xml';

export type SafeFetchResult =
  | { ok: true; html: string; upstreamStatus: number; mediaType: HtmlMediaType }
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
 * What a test may replace. None is read from a request or from the environment, and the
 * route cannot set them: it calls `safeFetch` at the end of this file, built with none.
 *
 * `openSocket` opens the connection once the guard has let a host through, and is handed the
 * validated address as an IP literal. Everything that refuses a host has run by then and cannot
 * be reached through it; testing/local-site.ts says what the tests' one bypasses.
 * `timeoutMs` shortens the deadline, so a test of it does not take ten seconds.
 * `startDeadline` starts the chain's one deadline, `AbortSignal.timeout` unless a test gives
 * it a clock of its own, so a test of the whole chain does not depend on the runner's speed.
 */
export type SafeFetchSeams = {
  openSocket?: Connector;
  timeoutMs?: number;
  startDeadline?: (ms: number) => AbortSignal;
};

const HTML_TYPES: HtmlMediaType[] = ['text/html', 'application/xhtml+xml'];
/** Brotli by spec 6.5. zstd too: undici would decode it although it was never asked for. */
const BLOCKED_ENCODINGS = ['br', 'zstd'];
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

export function createSafeFetch(seams: SafeFetchSeams = {}): SafeFetch {
  const timeoutMs = seams.timeoutMs ?? FETCH_TIMEOUT_MS;
  const startDeadline = seams.startDeadline ?? ((ms: number) => AbortSignal.timeout(ms));

  return async function safeFetch(url, { appUrl, signal }) {
    // One deadline for the whole chain: every hop and the body.
    const deadline = AbortSignal.any([startDeadline(timeoutMs), signal]);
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
        if (fetched.type === 'failed') {
          // A refusal stands; any other failure after the deadline is the deadline's.
          const timedOut = fetched.kind !== 'blocked_address' && deadline.aborted;
          return { ok: false, kind: timedOut ? 'fetch_timeout' : fetched.kind };
        }
        // Judged on its status and headers alone; its body was never let through.
        if (fetched.type === 'refused') {
          return { ok: false, kind: fetched.kind, upstreamStatus: fetched.status };
        }
        if (fetched.type === 'page') return await readPage(fetched, deadline);

        // Redirects are followed by hand, so that each target passes the URL rules above. A
        // sixth hop, or a redirect that names no target, ends the fetch. So does a target over
        // 2,048 characters, as sent or as resolved: parsing can shorten it (`/../`), so the
        // length is judged before the parser rewrites it, and again after.
        const { location, status } = fetched;
        const resolved =
          location !== undefined && URL.canParse(location, validated.url)
            ? new URL(location, validated.url).href
            : null;
        if (
          hop === MAX_REDIRECT_HOPS ||
          location === undefined ||
          resolved === null ||
          countCharacters(location) > MAX_URL_CHARS ||
          countCharacters(resolved) > MAX_URL_CHARS
        ) {
          return { ok: false, kind: 'fetch_failed', upstreamStatus: status };
        }
        target = resolved;
      } finally {
        await dispatcher.destroy().catch(() => {});
      }
    }
  };
}

/**
 * What one response is, judged on its status and headers before any of its body moves.
 * `page` is the only one whose body is read.
 */
type Judgement =
  | { type: 'page'; status: number; mediaType: HtmlMediaType }
  | { type: 'redirect'; status: number; location: string | undefined }
  | { type: 'refused'; status: number; kind: SafeFetchFailureKind };

/**
 * Judges a response by its status and headers, in the order of the failure table (spec 6.11):
 * a redirect is followed whatever its body; then the status; then, for a 2xx, the content
 * type, the content encoding and the early size check.
 *
 * - The content type is the media type that decides by the Fetch standard: the last valid one
 *   of a combined header (content-type.ts). Only `text/html` and `application/xhtml+xml` are
 *   read; anything else is `not_html`, whatever its content encoding.
 * - A blocked encoding on an HTML 2xx is a failed fetch.
 * - The early reject on `Content-Length` applies only when the body has no content encoding:
 *   the 2 MB limit is on the decoded body, and an encoded length says nothing about that. With
 *   an encoding, the count in `readBody` decides.
 */
function judge(status: number, headers: Record<string, string | string[] | undefined>): Judgement {
  const header = (name: string) => {
    const value = headers[name];
    return Array.isArray(value) ? value.join(', ') : (value ?? null);
  };
  if (REDIRECT_STATUSES.includes(status)) {
    return { type: 'redirect', status, location: header('location') ?? undefined };
  }
  const refused = (kind: SafeFetchFailureKind): Judgement => ({ type: 'refused', status, kind });
  if (status === 404 || status === 410) return refused('upstream_not_found');
  if (status === 401 || status === 403) return refused('upstream_forbidden');
  if (status < 200 || status > 299) return refused('fetch_failed');

  const essence = extractMediaType(header('content-type'))?.essence;
  const mediaType = HTML_TYPES.find((type) => type === essence);
  if (mediaType === undefined) return refused('not_html');

  const codings = (header('content-encoding') ?? '')
    .toLowerCase()
    .split(',')
    .map((coding) => coding.trim())
    .filter((coding) => coding !== '' && coding !== 'identity');
  if (codings.some((coding) => BLOCKED_ENCODINGS.includes(coding))) return refused('fetch_failed');
  if (codings.length === 0 && Number(header('content-length') ?? 0) > MAX_BODY_BYTES) {
    return refused('page_too_large');
  }
  return { type: 'page', status, mediaType };
}

/**
 * One request through the guard, with automatic redirects off.
 *
 * Every response is judged by `judgeBeforeTheBody` beneath the guard and beneath undici's
 * fetch, as its headers arrive. Only a page is let through. Anything else is aborted there:
 * undici's fetch never sees its headers, so it never builds a decoder, and no chunk of its body
 * is passed on. The judgement written down then says what it was.
 */
async function throughTheGuard(
  url: URL,
  agent: Agent,
  headers: Record<string, string>,
  deadline: AbortSignal,
): Promise<
  | (Extract<Judgement, { type: 'page' }> & { response: Response })
  | Exclude<Judgement, { type: 'page' }>
  | { type: 'failed'; kind: SafeFetchFailureKind }
> {
  let blocked: UrlBlockedEvent | undefined;
  const judged: { judgement?: Judgement } = {};
  try {
    const response = await guardedFetch(url, {
      dispatcher: agent.compose(judgeBeforeTheBody(judged)),
      redirect: 'manual',
      // Judged first by `judge`; the guard's own check stays behind it, and it also leaves
      // these out of `Accept-Encoding`.
      blockedEncodings: BLOCKED_ENCODINGS,
      // The library also times each call at its default of 10 s; this is the chain's deadline.
      signal: deadline,
      headers,
      credentials: 'omit',
      onUrlBlocked: (event) => void (blocked = event),
    });
    if (judged.judgement?.type === 'page') return { ...judged.judgement, response };
    await response.body?.cancel().catch(() => {});
    return { type: 'failed', kind: 'fetch_failed' }; // not reached: only a page is let through
  } catch (error) {
    const { judgement } = judged;
    if (judgement !== undefined && judgement.type !== 'page') return judgement;
    return { type: 'failed', kind: kindOfError(error, blocked) };
  }
}

/** Why a response is aborted beneath the fetch: it was judged, and it is not a page. */
class Judged extends Error {}

/**
 * An undici interceptor that judges each response as its headers arrive, before anything is
 * passed on. A page goes on to undici's fetch; anything else is aborted, and neither its
 * headers nor any chunk of its body goes further. Informational (1xx) responses are skipped.
 */
function judgeBeforeTheBody(judged: {
  judgement?: Judgement;
}): Dispatcher.DispatcherComposeInterceptor {
  return (dispatch) => (options, handler) => {
    let passing = false;
    return dispatch(options, {
      onRequestStart: (...args) => handler.onRequestStart?.(...args),
      onRequestUpgrade: (...args) => handler.onRequestUpgrade?.(...args),
      onResponseStart(controller, statusCode, responseHeaders, statusMessage) {
        // An informational response (103 Early Hints, 102 Processing) is not the answer: it is
        // neither judged nor passed on, and the final response that follows it is. undici's own
        // fetch skips these too, and the guard's handler above accepts only one response start.
        // undici refuses an unasked-for 100 or 101 itself, before any handler sees it.
        if (statusCode < 200) return;
        const judgement = judge(statusCode, responseHeaders);
        judged.judgement = judgement;
        if (judgement.type !== 'page') {
          controller.abort(new Judged(`a ${statusCode} judged on its headers`));
          return;
        }
        passing = true;
        handler.onResponseStart?.(controller, statusCode, responseHeaders, statusMessage);
      },
      onResponseData(controller, chunk) {
        if (passing) handler.onResponseData?.(controller, chunk);
      },
      onResponseEnd(controller, trailers) {
        if (passing) handler.onResponseEnd?.(controller, trailers);
      },
      onResponseError: (...args) => handler.onResponseError?.(...args),
    });
  };
}

/**
 * Maps what the guard threw. The library answers a name that does not resolve with the same
 * code as an unsafe one; the event it reports first tells them apart.
 */
function kindOfError(error: unknown, blocked: UrlBlockedEvent | undefined): SafeFetchFailureKind {
  if (!isGuardedFetchError(error)) return 'fetch_failed';
  if (error.code === GuardedFetchErrorCode.TIMEOUT) return 'fetch_timeout';
  // A refused connection, a broken response.
  if (error.code !== GuardedFetchErrorCode.HOSTNAME_UNSAFE) return 'fetch_failed';
  const unresolved = blocked?.subReason === HostnameUnsafeSubReason.DNS_RESOLUTION_FAILED;
  return unresolved ? 'fetch_failed' : 'blocked_address';
}

/** Reads and decodes the body of a response judged to be a page. */
async function readPage(
  page: Extract<Judgement, { type: 'page' }> & { response: Response },
  deadline: AbortSignal,
): Promise<SafeFetchResult> {
  const { response, status: upstreamStatus, mediaType } = page;
  try {
    const bytes = await readBody(response);
    if (bytes === null) return { ok: false, kind: 'page_too_large', upstreamStatus };
    const html = decodeHtml(bytes, response.headers.get('content-type'));
    return { ok: true, html, upstreamStatus, mediaType };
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

/** The `safeFetch` the route calls. It has no seam: the guard is whole. */
export const safeFetch: SafeFetch = createSafeFetch();
