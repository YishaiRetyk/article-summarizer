/**
 * The one structured log line per request of spec 6.12, built by one allowlisted function. Only
 * the fields below can reach it, each copied by name and checked for its type, so nothing else
 * (the IP or its hash, a secret, a header, the URL's path or query, the HTML, the article text,
 * the prompt, the summary, its id, the steer or its key) can be logged by mistake.
 */

export const STEPS = [
  'door',
  'lookup',
  'steer',
  'limits',
  'text',
  'fetch',
  'extract',
  'llm',
  'save',
  'prune',
] as const;
export type Step = (typeof STEPS)[number];

export type LogFields = {
  request_id: string;
  /** A failure code, or `created`, `hit` or `lost_race`. */
  outcome_code: string;
  status: number;
  hit: boolean;
  /** The normalized URL's host only. */
  url_host: string | null;
  upstream_status: number | null;
  provider: string | null;
  model: string | null;
  attempts: number;
  truncated: boolean | null;
  extracted_chars: number | null;
  steer_sent: boolean;
  steer_applied: boolean;
  stored_text_reused: boolean;
  /** Whether pruning the stored texts failed after a save; null when it did not run. */
  prune_failed: boolean | null;
  durations_ms: Partial<Record<Step, number>>;
};

const HOST = /^[a-z0-9.-]{1,253}$/;
const CODE = /^[a-z_]{1,40}$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const text = (value: unknown, pattern: RegExp) =>
  typeof value === 'string' && pattern.test(value) ? value : null;
const integer = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : null);
const flag = (value: unknown) => (typeof value === 'boolean' ? value : null);

/** The line, as JSON. A field of the wrong shape is written as null, never as given. */
export function buildLogLine(fields: LogFields): string {
  const durations: Partial<Record<Step, number>> = {};
  for (const step of STEPS) {
    const ms = integer(fields.durations_ms?.[step]);
    if (ms !== null) durations[step] = ms;
  }
  return JSON.stringify({
    request_id: text(fields.request_id, UUID),
    outcome_code: text(fields.outcome_code, CODE),
    status: integer(fields.status),
    hit: flag(fields.hit),
    url_host: text(fields.url_host, HOST),
    upstream_status: integer(fields.upstream_status),
    provider: text(fields.provider, NAME),
    model: text(fields.model, NAME),
    attempts: integer(fields.attempts),
    truncated: flag(fields.truncated),
    extracted_chars: integer(fields.extracted_chars),
    steer_sent: flag(fields.steer_sent),
    steer_applied: flag(fields.steer_applied),
    stored_text_reused: flag(fields.stored_text_reused),
    prune_failed: flag(fields.prune_failed),
    durations_ms: durations,
  });
}
