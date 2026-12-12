/**
 * The one structured log line per follow-up request, built by one allowlisted function, like the
 * summary route's (spec 6.12). Only the fields below can reach it, each copied by name and
 * checked for its type. Never in it (spec 7.3): the question, the answer, the summary's id, and
 * everything on 6.12's list (the IP or its hash, the URL, the article text, the prompt).
 */

export const FOLLOW_UP_STEPS = ['door', 'limits', 'load', 'llm'] as const;
export type FollowUpStep = (typeof FOLLOW_UP_STEPS)[number];

export type FollowUpLogFields = {
  request_id: string;
  /** A failure code, or `answered` or `not_answered`. */
  outcome_code: string;
  status: number;
  provider: string | null;
  model: string | null;
  attempts: number;
  /** Whether the stored text the answer came from was the first part only; null before loading. */
  truncated: boolean | null;
  durations_ms: Partial<Record<FollowUpStep, number>>;
};

const CODE = /^[a-z_]{1,40}$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const text = (value: unknown, pattern: RegExp) =>
  typeof value === 'string' && pattern.test(value) ? value : null;
const integer = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : null);
const flag = (value: unknown) => (typeof value === 'boolean' ? value : null);

/** The line, as JSON. A field of the wrong shape is written as null, never as given. */
export function buildFollowUpLogLine(fields: FollowUpLogFields): string {
  const durations: Partial<Record<FollowUpStep, number>> = {};
  for (const step of FOLLOW_UP_STEPS) {
    const ms = integer(fields.durations_ms?.[step]);
    if (ms !== null) durations[step] = ms;
  }
  return JSON.stringify({
    route: 'follow-up',
    request_id: text(fields.request_id, UUID),
    outcome_code: text(fields.outcome_code, CODE),
    status: integer(fields.status),
    provider: text(fields.provider, NAME),
    model: text(fields.model, NAME),
    attempts: integer(fields.attempts),
    truncated: flag(fields.truncated),
    durations_ms: durations,
  });
}
