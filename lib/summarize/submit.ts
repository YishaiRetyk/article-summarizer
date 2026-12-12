// The page's side of `POST /api/summarize` (spec 6.1, 11.2, 11.5): one request, never retried by
// the client, and the sentence for whatever comes back. Reads no environment.
import { browserAnalytics, type BrowserAnalytics } from '../analytics/browser';
import type { FailureBody, SummarizeRequest, SummarizeSuccess } from './api';
import { FAILURES, failureMessage, type FailureCode } from './errors';

/** The page's own sentences (spec 11.5). */
export const SENTENCES = {
  empty: 'Paste a link to an article.',
  waiting: 'Fetching and summarizing the article. This usually takes under 20 seconds.',
  slow: 'Still working. Slow sites can take up to a minute. You can keep reading the list.',
  created: "Summarized. It's at the top of the list.",
  hit: "Already summarized. It's highlighted in the list.",
  savedEarlier: 'Already summarized. It was saved earlier and is shown at the top of the list.',
  gaveUp:
    'No reply after a minute. If the summary was made, it will appear in the list. Otherwise try again.',
  offline: "Couldn't reach the server. Check your connection and try again.",
  steerIgnored:
    "That steer asked for more than a summary can change, so here is the ordinary summary. A steer can choose what to emphasize or who it's for.",
} as const;

/** The quick picks under the steer field (spec 11.2). */
export const QUICK_PICKS = ['For a beginner', 'Just the numbers', 'For an expert'] as const;
/** The steer's count shows from this many characters (spec 11.2). */
export const STEER_COUNT_FROM = 100;
/** The spoken count waits this long after the typing stops (spec 11.2). */
export const STEER_COUNT_SPOKEN_AFTER_MS = 1_000;

/**
 * Characters as the server counts them (spec 6.4): code points after NFC, so an emoji is one and
 * a decomposed "é" is one.
 */
export function steerCharacters(steer: string): number {
  return [...steer.normalize('NFC')].length;
}

/**
 * The steer field's own limit, in place of `maxlength`, which counts UTF-16 units and so would
 * stop 61 emoji at 60. A value over 120 characters keeps its first 120 code points as typed,
 * which are never more than 120 characters after NFC.
 */
export function withinSteerLimit(value: string, limit: number): string {
  return steerCharacters(value) <= limit ? value : [...value].slice(0, limit).join('');
}

/** The example link of "Try an example" (as the prototype). */
export const EXAMPLE_URL = 'https://paulgraham.com/greatwork.html';
/** The wording changes after 10 s; the page gives up at 60 s (spec 6.10, 11.5). */
export const SLOW_AFTER_MS = 10_000;
export const GIVE_UP_AFTER_MS = 60_000;

/** Refusals about one field, shown under it rather than on the plate (spec 11.5). */
const FIELD_OF: Readonly<Record<string, 'url' | 'steer'>> = {
  invalid_url: 'url',
  invalid_steer: 'steer',
  steer_limit_reached: 'steer',
};

/** What the visitor typed: the link (with its scheme) and the steer, as typed. */
export type SubmitInput = { url: string; steer: string };

export type SubmitOutcome =
  /** `steerIgnored`: a steer was sent and not applied; the summary is the ordinary one. */
  | { kind: 'success'; created: boolean; summary: unknown; steerIgnored: boolean }
  /** `field`: the field the refusal is about, or null when it goes on the plate. */
  | { kind: 'failure'; code: string; message: string; field: 'url' | 'steer' | null }
  /** The request could not be sent or no answer came: no connection. */
  | { kind: 'offline' }
  /** The signal fired: the page gave up. */
  | { kind: 'aborted' };

/**
 * A link typed without a scheme gets `https://` in front; anything that starts like a scheme
 * (`name:`) is left as typed, so a mistyped one (`https:/x`, `htp://x`) reaches the server as typed.
 * `example.com:8080/path` and `localhost:3000` start like a scheme but are a host and a port: as the
 * URL standard reads a port, one or more digits follow the colon, up to `/`, `?`, `#` or the end.
 */
export function withScheme(typed: string): string {
  const link = typed.trim();
  const scheme = /^[a-z][a-z\d+.-]*:/i.exec(link);
  if (!scheme) return `https://${link}`;
  const hostAndPort = /^\d+(?:[/?#]|$)/.test(link.slice(scheme[0].length));
  return hostAndPort ? `https://${link}` : link;
}

/** The short form of a link the plate and the hidden status line show (as the prototype). */
export function shortLink(url: string): string {
  const s = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
  return s.length > 56 ? `${s.slice(0, 55)}…` : s;
}

const knownCode = (code: unknown): code is FailureCode =>
  typeof code === 'string' && Object.hasOwn(FAILURES, code);

/**
 * The sentence for a failure: the error map's own, with `N` worked out from `retryAfterSeconds`
 * (rounded up, never below 1, singular for 1). A code the page does not know, or one with no
 * sentence of its own, says "Something went wrong."
 */
export function sentenceFor(error: FailureBody['error'] | undefined): string {
  if (error && knownCode(error.code)) {
    const sentence = failureMessage(error.code, error.retryAfterSeconds ?? 0);
    if (sentence !== '') return sentence;
  }
  return failureMessage('internal_error');
}

export async function submitSummary(
  { url, steer }: SubmitInput,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  analytics: Pick<BrowserAnalytics, 'capture' | 'ids'> = browserAnalytics,
): Promise<SubmitOutcome> {
  // The server normalizes and judges the steer; an empty one is not sent. The body carries the
  // browser's PostHog ids, when the script has loaded, and the proof run's label (spec 10.3).
  const body: SummarizeRequest = {
    ...(steer === '' ? { url } : { url, steer }),
    ...analytics.ids(),
  };
  // Spec 10.1: on submit, immediately before the POST. Nothing about the URL.
  analytics.capture('summary_submitted', { has_steer: steer !== '' });
  let response: Response;
  try {
    response = await fetchImpl('/api/summarize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    return signal.aborted ? { kind: 'aborted' } : { kind: 'offline' };
  }

  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    if (signal.aborted) return { kind: 'aborted' };
  }

  if (response.status === 200 || response.status === 201) {
    const success = json as Partial<SummarizeSuccess> | null;
    if (success && typeof success.summary === 'object' && success.summary !== null) {
      return {
        kind: 'success',
        created: response.status === 201,
        summary: success.summary,
        steerIgnored: success.steerIgnored === true,
      };
    }
  }
  const error = (json as Partial<FailureBody> | null)?.error;
  const code = error && knownCode(error.code) ? error.code : 'internal_error';
  return { kind: 'failure', code, message: sentenceFor(error), field: FIELD_OF[code] ?? null };
}
