/**
 * The events of spec 10.1 and their properties (10.2): one schema, shared by the browser and the
 * server, and one allowlisted function that builds every event from it. Only the properties the
 * schema names can reach an event, each copied by name and checked for its shape, so nothing on
 * spec 6.12's list (the URL's path or query, the article text, the summary or its id, the steer,
 * the question, the answer, a message or a stack) can be sent by mistake. Reads no environment.
 */

export const EVENT_NAMES = [
  'summary_submitted',
  'summary_request_success',
  'summary_request_failure',
  'gemini_summary_success',
  'gemini_summary_failure',
  'followup_submitted',
  'followup_request_success',
  'followup_request_failure',
  'gemini_followup_success',
  'gemini_followup_failure',
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export const ENVIRONMENTS = ['production', 'preview', 'development'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** Vercel's environment; anything else, an empty value included, is a local run. */
export function environmentFrom(value: string | undefined): Environment {
  return (ENVIRONMENTS as readonly string[]).includes(value ?? '')
    ? (value as Environment)
    : 'development';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The shape of each kind of value, and what it is checked against. */
const KINDS = {
  environment: (v: unknown) => (ENVIRONMENTS as readonly unknown[]).includes(v),
  boolean: (v: unknown) => typeof v === 'boolean',
  /** A count or a duration in whole milliseconds. */
  count: (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0,
  /** An HTTP status. */
  status: (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 100 && (v as number) <= 599,
  /** An outcome or failure code, an error kind. */
  code: (v: unknown) => typeof v === 'string' && /^[a-z_]{1,40}$/.test(v),
  /** The normalized URL's host, and nothing after it. */
  host: (v: unknown) => typeof v === 'string' && /^[a-z0-9.-]{1,253}$/.test(v),
  /** A provider's or a model's name. */
  name: (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(v),
  /** An error's class name, and never its message. */
  className: (v: unknown) => typeof v === 'string' && /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(v),
  uuid: (v: unknown) => typeof v === 'string' && UUID.test(v),
} as const;
type Kind = keyof typeof KINDS;

type ValueOf<K extends Kind> = K extends 'environment'
  ? Environment
  : K extends 'boolean'
    ? boolean
    : K extends 'count' | 'status'
      ? number
      : string;

/** `always`: every event carries it, as null when unknown. `sometimes`: only when given. */
type Schema = { always: Record<string, Kind>; sometimes: Record<string, Kind> };

const COMMON = { environment: 'environment', is_proof: 'boolean' } as const;
const SERVER = { ...COMMON, request_id: 'uuid', has_browser_id: 'boolean' } as const;
/** `$session_id` when the browser sent one. */
const SESSION = { $session_id: 'uuid' } as const;

const SUMMARY_TERMINAL = {
  ...SERVER,
  outcome_code: 'code',
  http_status: 'status',
  url_host: 'host',
  upstream_status: 'status',
  provider: 'name',
  model: 'name',
  attempts: 'count',
  truncated: 'boolean',
  extracted_chars: 'count',
  has_steer: 'boolean',
  steer_applied: 'boolean',
  text_reused: 'boolean',
  duration_ms: 'count',
  lookup_ms: 'count',
  limits_ms: 'count',
  fetch_ms: 'count',
  extract_ms: 'count',
  llm_ms: 'count',
  save_ms: 'count',
} as const;

const ATTEMPT = {
  ...SERVER,
  provider: 'name',
  model: 'name',
  attempt: 'count',
  success: 'boolean',
  duration_ms: 'count',
  truncated: 'boolean',
  input_tokens: 'count',
  output_tokens: 'count',
} as const;

const FOLLOWUP_TERMINAL = {
  ...SERVER,
  outcome_code: 'code',
  http_status: 'status',
  attempts: 'count',
  truncated: 'boolean',
  duration_ms: 'count',
  limits_ms: 'count',
  lookup_ms: 'count',
  llm_ms: 'count',
  provider: 'name',
  model: 'name',
} as const;

const SCHEMA = {
  summary_submitted: { always: { ...COMMON, has_steer: 'boolean' }, sometimes: {} },
  followup_submitted: { always: COMMON, sometimes: {} },
  // `cached` on success only; `error_class` on `internal_error` only.
  summary_request_success: {
    always: { ...SUMMARY_TERMINAL, cached: 'boolean' },
    sometimes: SESSION,
  },
  summary_request_failure: {
    always: SUMMARY_TERMINAL,
    sometimes: { ...SESSION, error_class: 'className' },
  },
  // `error_kind` on failure; `has_steer` on summary attempts.
  gemini_summary_success: { always: { ...ATTEMPT, has_steer: 'boolean' }, sometimes: SESSION },
  gemini_summary_failure: {
    always: { ...ATTEMPT, error_kind: 'code', has_steer: 'boolean' },
    sometimes: SESSION,
  },
  followup_request_success: { always: FOLLOWUP_TERMINAL, sometimes: SESSION },
  followup_request_failure: { always: FOLLOWUP_TERMINAL, sometimes: SESSION },
  gemini_followup_success: { always: ATTEMPT, sometimes: SESSION },
  gemini_followup_failure: { always: { ...ATTEMPT, error_kind: 'code' }, sometimes: SESSION },
} as const satisfies Record<EventName, Schema>;

type SchemaOf<N extends EventName> = (typeof SCHEMA)[N];

/** What a caller passes: every `always` property (null when unknown), any `sometimes` one. */
export type EventInput<N extends EventName> = {
  -readonly [K in keyof SchemaOf<N>['always']]: SchemaOf<N>['always'][K] extends Kind
    ? ValueOf<SchemaOf<N>['always'][K]> | null
    : never;
} & {
  -readonly [K in keyof SchemaOf<N>['sometimes']]?: SchemaOf<N>['sometimes'][K] extends Kind
    ? ValueOf<SchemaOf<N>['sometimes'][K]> | null
    : never;
};

export type BuiltEvent = {
  event: EventName;
  properties: Record<string, string | number | boolean | null>;
};

/** The names an event may carry: `always` every time, `sometimes` only when given. */
export function propertyNames(name: EventName): { always: string[]; sometimes: string[] } {
  const schema: Schema = SCHEMA[name];
  return { always: Object.keys(schema.always), sometimes: Object.keys(schema.sometimes) };
}

/**
 * The one builder. Every `always` property is copied by name, as null when it is missing or of
 * the wrong shape; a `sometimes` property only when it is given and of the right shape. Nothing
 * else is copied.
 */
export function buildEvent<N extends EventName>(name: N, input: EventInput<N>): BuiltEvent {
  const schema: Schema = SCHEMA[name];
  const given = input as Record<string, unknown>;
  const properties: BuiltEvent['properties'] = {};
  for (const [key, kind] of Object.entries(schema.always)) {
    const value = given[key];
    properties[key] = KINDS[kind](value) ? (value as string | number | boolean) : null;
  }
  for (const [key, kind] of Object.entries(schema.sometimes)) {
    const value = given[key];
    if (KINDS[kind](value)) properties[key] = value as string | number | boolean;
  }
  return { event: name, properties };
}
