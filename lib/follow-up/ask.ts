// The page's side of `POST /api/follow-up` (spec 7, 11.4, 11.5): one request, never retried by
// the client, and the sentence for whatever comes back. Reads no environment.
import { browserAnalytics, type BrowserAnalytics } from '../analytics/browser';
import type { FollowUpFailureBody, FollowUpRequest, FollowUpSuccess } from './api';
import { FOLLOW_UP_FAILURES, followUpFailureMessage, type FollowUpFailureCode } from './errors';

/** The page's own sentences for a question (spec 11.4, 11.5). */
export const ASK_SENTENCES = {
  waiting: 'Finding the answer in the article…',
  slow: 'Still looking…',
  /** Said, not shown: the answer itself sits outside the status region (spec 11.7). */
  ready: 'Answer ready.',
  notAnswered: "The article doesn't answer that.",
  gaveUp: 'No answer after 40 seconds. Try again.',
  offline: "Couldn't reach the server. Check your connection and try again.",
  /** An empty question, refused by the page itself with the route's own sentence. */
  empty: FOLLOW_UP_FAILURES.invalid_question.sentence as string,
} as const;

/** Characters as the server counts a question (spec 7.1 step 2): code points after NFC. */
export function questionCharacters(question: string): number {
  return [...question.normalize('NFC')].length;
}

/**
 * The ask field's own limit, in place of `maxlength`, which counts UTF-16 units and so would stop
 * 151 emoji at 150. A value within the limit is kept as typed; one over it keeps the first `limit`
 * characters of its NFC form, which is what the server would count.
 */
export function withinQuestionLimit(value: string, limit: number): string {
  if (questionCharacters(value) <= limit) return value;
  return [...value.normalize('NFC')].slice(0, limit).join('');
}

/** The wording changes after 10 s; the page gives up at 40 s (spec 7.2, 11.4). */
export const ASK_SLOW_AFTER_MS = 10_000;
export const ASK_GIVE_UP_AFTER_MS = 40_000;

export type AskOutcome =
  | { kind: 'answered'; text: string; language: string }
  | { kind: 'not_answered'; language: string }
  | { kind: 'failure'; code: FollowUpFailureCode; message: string }
  /** The request could not be sent or no answer came: no connection. */
  | { kind: 'offline' }
  /** The signal fired: the page gave up. */
  | { kind: 'aborted' };

const LANGUAGE = /^[a-z]{2,3}$/;
const knownCode = (code: unknown): code is FollowUpFailureCode =>
  typeof code === 'string' && Object.hasOwn(FOLLOW_UP_FAILURES, code);

export async function askQuestion(
  { summaryId, question }: Pick<FollowUpRequest, 'summaryId' | 'question'>,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  analytics: Pick<BrowserAnalytics, 'capture' | 'ids'> = browserAnalytics,
): Promise<AskOutcome> {
  // The server normalizes and judges the question. The body carries the browser's PostHog ids,
  // when the script has loaded, and the proof run's label (spec 10.3).
  const body: FollowUpRequest = { summaryId, question, ...analytics.ids() };
  // Spec 10.1: on asking, immediately before the POST. Nothing of the question or the row.
  analytics.capture('followup_submitted', {});
  let response: Response;
  try {
    response = await fetchImpl('/api/follow-up', {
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

  if (response.status === 200) {
    const answer = (json as Partial<FollowUpSuccess> | null)?.answer;
    if (
      answer &&
      typeof answer.answered === 'boolean' &&
      typeof answer.text === 'string' &&
      typeof answer.language === 'string' &&
      LANGUAGE.test(answer.language)
    ) {
      return answer.answered
        ? { kind: 'answered', text: answer.text, language: answer.language }
        : { kind: 'not_answered', language: answer.language };
    }
  }

  // A code the page does not know, or one with no sentence of its own, says "Something went wrong."
  const error = (json as Partial<FollowUpFailureBody> | null)?.error;
  if (error && knownCode(error.code)) {
    const message = followUpFailureMessage(error.code, error.retryAfterSeconds ?? 0);
    if (message !== '') return { kind: 'failure', code: error.code, message };
  }
  return {
    kind: 'failure',
    code: 'internal_error',
    message: followUpFailureMessage('internal_error'),
  };
}
