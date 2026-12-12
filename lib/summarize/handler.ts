import 'server-only';

import type { ServerEvent } from '../analytics/deliver';
import { buildEvent, type Environment, type EventInput } from '../analytics/events';
import { identityFrom, serverIdentity, type Identity } from '../analytics/identity';
import { countCharacters } from '../characters';
import type { Extraction } from '../extract/extract';
import type { SafeFetch } from '../fetch/safe-fetch';
import {
  DOOR_LOOKUP_LIMITS_MS,
  INVALID_OUTPUT_RETRIES,
  LLM_BUSY_RETRY_AFTER_SECONDS,
  LLM_STAGE_MS,
  MAX_ATTEMPTS,
  MAX_BODY_BYTES,
  MAX_STORED_TEXTS,
  REQUEST_DEADLINE_MS,
  RESERVATION_MS,
  SAVE_MS,
  SHORTLY_RETRY_AFTER_SECONDS,
  SUMMARIES_PER_IP_PER_HOUR,
  UNAVAILABLE_RETRY_DELAYS_MS,
} from '../llm/limits';
import { buildSummaryRequest } from '../llm/messages';
import { ProviderError, type SummaryProvider, type SummaryResult } from '../llm/provider';
import { validateSummary, type ValidSummary } from '../llm/validate';
import { isRefusedRegion } from '../region';
import { normalizeUrl } from '../url/url-rules';
import { echoCheckFires } from './echo';
import { failureResponse, type Failure, type FailureCode } from './errors';
import { clientNetwork, hashNetwork } from './ip';
import { buildLogLine, type LogFields, type Step } from './log';
import type { SummarizeSuccess } from './api';
import { judgeSteer } from './steer';
import { StoreError, type SaveResult, type SummaryRow, type SummaryStore } from './store';
import { MAX_STEERED_ROWS } from '../limits';

/** What needs the server's configuration. Null when a server variable is missing. */
export type Backend = {
  store: SummaryStore;
  provider: SummaryProvider;
  dailyRequestCap: number;
  ipHashSecret: string;
};

/** Everything the summary route depends on, so a test can run it with fakes. */
export type SummarizeDeps = {
  backend: Backend | null;
  safeFetch: SafeFetch;
  extractArticle: (html: string, url: string) => Extraction;
  /** Milliseconds, for the durations and the LLM stage's budget. */
  now: () => number;
  /** Waits before a retry. Rejects when the signal fires. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Receives the one log line of the request. */
  log: (line: string) => void;
  newRequestId: () => string;
  /**
   * Receives each event of spec 10 as it happens: one terminal event per response, one per LLM
   * attempt. The route delivers them in `after()` (spec 10.5).
   */
  record: (event: ServerEvent) => void;
  /** Vercel's environment, on every event. */
  environment: Environment;
  /** Milliseconds since the epoch, for the time each event happened. `Date.now` by default. */
  wallClock?: () => number;
  /** Spec 6.10's budgets; a test may shorten them. */
  budgets?: Partial<typeof BUDGETS>;
};

const BUDGETS = {
  deadline: REQUEST_DEADLINE_MS,
  doorLookupLimits: DOOR_LOOKUP_LIMITS_MS,
  reservation: RESERVATION_MS,
  llm: LLM_STAGE_MS,
  save: SAVE_MS,
};

export type { SummarizeSuccess } from './api';

/** Thrown when a stage's budget runs out. */
class StageTimeout extends Error {}

/** Runs `work` with a signal that fires when the stage's budget or the parent runs out. */
async function withinBudget<T>(
  ms: number,
  parent: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(ms)]);
  const expired = new Promise<never>((_resolve, reject) => {
    const fire = () => reject(new StageTimeout());
    if (signal.aborted) fire();
    else signal.addEventListener('abort', fire, { once: true });
  });
  expired.catch(() => {});
  return Promise.race([work(signal), expired]);
}

/**
 * A failure that ends the request. Thrown inside the flow, answered by the handler. `cause` is
 * the error behind an `internal_error`, whose class name alone goes on the event.
 */
class Refusal extends Error {
  constructor(
    readonly failure: Failure,
    readonly causeError?: unknown,
  ) {
    super(failure.code);
  }
}
const refuse = (code: FailureCode, retryAfterSeconds?: number, cause?: unknown): never => {
  throw new Refusal({ code, retryAfterSeconds }, cause);
};

/** An error's class name, and never its message (spec 10.2, `error_class`). */
function errorClass(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const name = (error as { constructor?: { name?: unknown } }).constructor?.name;
  return typeof name === 'string' && name !== '' ? name : null;
}
/** The database could not be reached: fail closed. */
const unavailable = (): never => refuse('service_unavailable', SHORTLY_RETRY_AFTER_SECONDS);

/**
 * `POST /api/summarize`: the steps of spec 6.2, in order. Answers every request, success or
 * failure, with `X-Request-Id`, and writes exactly one log line.
 */
export async function handleSummarize(request: Request, deps: SummarizeDeps): Promise<Response> {
  const budgets = { ...BUDGETS, ...deps.budgets };
  const startedAt = deps.now();
  const wallClock = deps.wallClock ?? Date.now;
  const requestId = deps.newRequestId();
  /** The server's until the body is read; the browser's when it sent good ids (spec 10.3). */
  let identity: Identity = serverIdentity(requestId);
  /** True once the URL and the steer passed validation, so the host may leave (spec 10.2). */
  let validated = false;
  const deadline = AbortSignal.timeout(budgets.deadline);
  const durations: Partial<Record<Step, number>> = {};
  const fields: LogFields = {
    request_id: requestId,
    outcome_code: 'internal_error',
    status: 500,
    hit: false,
    url_host: null,
    upstream_status: null,
    provider: deps.backend?.provider.name ?? null,
    model: deps.backend?.provider.model ?? null,
    attempts: 0,
    truncated: null,
    extracted_chars: null,
    steer_sent: false,
    steer_applied: false,
    stored_text_reused: false,
    prune_failed: null,
    durations_ms: durations,
  };

  /** The LLM stage, started by the first attempt. */
  let llm: {
    start: number;
    signal: AbortSignal;
    unavailableRetries: number;
    invalidRetries: number;
  } | null = null;

  /** Times one step into the log line's durations. */
  async function timed<T>(step: Step, work: () => Promise<T> | T): Promise<T> {
    const from = deps.now();
    try {
      return await work();
    } finally {
      durations[step] = (durations[step] ?? 0) + Math.round(deps.now() - from);
    }
  }

  /** The properties every server event carries (spec 10.2). */
  const serverProperties = () => ({
    environment: deps.environment,
    is_proof: identity.isProof,
    request_id: requestId,
    has_browser_id: identity.hasBrowserId,
    ...(identity.sessionId ? { $session_id: identity.sessionId } : {}),
  });
  const record = (event: ReturnType<typeof buildEvent>) =>
    deps.record({ ...event, distinctId: identity.distinctId, at: wallClock() });

  let response: Response;
  let cached = false;
  let errorClassName: string | null = null;
  try {
    const { status, body, outcome } = await run();
    fields.outcome_code = outcome;
    cached = body.cached;
    response = Response.json(body, {
      status,
      headers: { 'X-Request-Id': requestId, 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    // Anything not foreseen is `internal_error`; the error itself is never logged or sent, only
    // its class name on the event.
    const failure: Failure = error instanceof Refusal ? error.failure : { code: 'internal_error' };
    if (failure.code === 'internal_error') {
      errorClassName = errorClass(error instanceof Refusal ? error.causeError : error);
    }
    fields.outcome_code = failure.code;
    response = failureResponse(failure, requestId);
  }
  fields.status = response.status;
  deps.log(buildLogLine(fields));
  recordTerminal(response.status);
  return response;

  /** The one terminal event of this response (spec 10.1, 10.2). */
  function recordTerminal(status: number) {
    const sum = (...steps: Step[]) =>
      steps.some((s) => durations[s] !== undefined)
        ? steps.reduce((total, s) => total + (durations[s] ?? 0), 0)
        : null;
    const properties: EventInput<'summary_request_failure'> = {
      ...serverProperties(),
      outcome_code: fields.outcome_code,
      http_status: status,
      url_host: validated ? fields.url_host : null,
      upstream_status: fields.upstream_status,
      provider: fields.provider,
      model: fields.model,
      attempts: fields.attempts,
      truncated: fields.truncated,
      extracted_chars: fields.extracted_chars,
      has_steer: fields.steer_sent,
      steer_applied: fields.steer_applied,
      text_reused: fields.stored_text_reused,
      duration_ms: Math.round(deps.now() - startedAt),
      lookup_ms: sum('lookup', 'text'),
      limits_ms: sum('steer', 'limits'),
      fetch_ms: sum('fetch'),
      extract_ms: sum('extract'),
      llm_ms: sum('llm'),
      save_ms: sum('save', 'prune'),
    };
    if (status === 200 || status === 201) {
      record(buildEvent('summary_request_success', { ...properties, cached }));
    } else {
      if (errorClassName) properties.error_class = errorClassName;
      record(buildEvent('summary_request_failure', properties));
    }
  }

  async function run(): Promise<{ status: number; body: SummarizeSuccess; outcome: string }> {
    // The door, the lookup, the limits and the stored-text read share one budget (spec 6.10).
    const early = AbortSignal.any([deadline, AbortSignal.timeout(budgets.doorLookupLimits)]);

    // 1. Door. The browser's ids are read as soon as there is a body (spec 10.3).
    const body = await timed('door', () =>
      readDoor(request, (raw) => (identity = identityFrom(raw, requestId))),
    );
    const { url: typed, steer } = body;

    // Missing server configuration fails closed, before anything is looked up.
    const backend = deps.backend ?? unavailable();
    const { store, provider, dailyRequestCap: cap } = backend;

    // 2. Validate and normalize the URL, then the steer (spec 6.4). An empty steer is no steer.
    const normalized = normalizeUrl(typed);
    if (!normalized.ok) return refuse(normalized.code);
    const url = normalized.url;
    fields.url_host = new URL(url).hostname;
    const judged = judgeSteer(steer);
    fields.steer_sent = !judged.ok || judged.steer !== null;
    if (!judged.ok) return refuse('invalid_steer');
    validated = true;
    const steered = judged.steer;
    const steerKey = steered?.key ?? '';

    // 3. Lookup. A hit returns at once and counts against no limit.
    const saved = await timed('lookup', () =>
      inStage(early, (signal) => store.lookup(url, steerKey, signal)),
    );
    if (saved) {
      fields.hit = true;
      return { status: 200, body: { summary: saved, cached: true, requestId }, outcome: 'hit' };
    }

    // 4. Regional check (spec 6.9): every path that would cause an LLM call is refused for a
    // refused region, before anything is counted, charged or fetched. A hit was served above.
    if (isRefusedRegion(request.headers)) return refuse('region_unavailable');

    // 5. Steer limit: a new steer on a URL that has five steered rows is refused, before any
    // limit is charged (spec 18 item 1). save_summary checks again inside its transaction.
    if (steered) {
      const count = await timed('steer', () =>
        inStage(early, (signal) => store.countSteeredRows(url, signal)),
      );
      if (count >= MAX_STEERED_ROWS) return refuse('steer_limit_reached');
    }

    // 6. Per-IP limit, charged and never refunded, and a read of the daily cap.
    const network = clientNetwork(request.headers);
    if (network === null) return unavailable();
    const ipHash = hashNetwork(network, backend.ipHashSecret);
    const limits = await timed('limits', () =>
      inStage(early, (signal) => store.preflight(ipHash, SUMMARIES_PER_IP_PER_HOUR, cap, signal)),
    );
    if (limits.outcome === 'ip_limited') return refuse('rate_limited', limits.retryAfterSeconds);
    if (limits.outcome === 'cap_reached') {
      return refuse('daily_cap_reached', limits.retryAfterSeconds);
    }

    // 7. Stored text: when the URL's text is stored, the fetch and the extraction are skipped.
    let article = await timed('text', () =>
      inStage(early, (signal) => store.readArticleText(url, signal)),
    );
    if (article) {
      fields.stored_text_reused = true;
      fields.extracted_chars = countCharacters(article.text);
    } else {
      // 8. Fetch. The app's URL for the User-Agent is the request's own origin.
      const fetched = await timed('fetch', () =>
        deps.safeFetch(url, { appUrl: new URL(request.url).origin, signal: deadline }),
      );
      fields.upstream_status = fetched.upstreamStatus ?? null;
      if (!fetched.ok) return refuse(fetched.kind);

      // 9. Extract.
      const extraction = await timed('extract', () => deps.extractArticle(fetched.html, url));
      if (!extraction.ok) return refuse(extraction.kind);
      article = { title: extraction.title, text: extraction.text, truncated: extraction.truncated };
      fields.extracted_chars = extraction.chars;
    }
    fields.truncated = article.truncated;

    const text = article;

    // 10 and 11. Reserve, then summarize, with the retry rule. The steer goes into its block.
    let summary = await timed('llm', () => summarize(store, provider, cap, text, steered?.text));

    // 12. Steer outcome (spec 6.7). When no steer was sent, the flag is ignored.
    const outcome = steered ? steerOutcome(steered.text, summary, text) : 'none';
    fields.steer_applied = outcome === 'applied';
    const steerIgnored = outcome === 'flag_false' || outcome === 'echo';
    if (outcome === 'echo') {
      // The echo check fired: this output is not saved. The unsteered row if the URL has one;
      // otherwise one more attempt with no steer, an ordinary attempt (spec 18 item 4).
      const unsteered = await timed('lookup', async () => {
        try {
          return await withinBudget(budgets.save, deadline, (signal) =>
            store.lookup(url, '', signal),
          );
        } catch {
          return unavailable();
        }
      });
      if (unsteered) return answer(unsteered, false, true);
      if (fields.attempts >= MAX_ATTEMPTS) return refuse('llm_invalid_output');
      summary = await timed('llm', () => summarize(store, provider, cap, text));
    }
    // Only an applied steer makes a steered row; an ignored one saves or returns the ordinary row.
    const saveSteer = outcome === 'applied' && steered ? steered : null;

    // 13. Save the text and the row in one transaction, retried once.
    const result = await timed('save', async (): Promise<SaveResult> => {
      const input = {
        url,
        steer: saveSteer?.text ?? '',
        steerKey: saveSteer?.key ?? '',
        title: article.title,
        language: summary.language,
        takeaway: summary.takeaway,
        keyPoints: summary.keyPoints,
        truncated: article.truncated,
        text: article.text,
      };
      for (let tries = 1; ; tries += 1) {
        try {
          return await withinBudget(budgets.save, deadline, (signal) =>
            store.saveSummary(input, signal),
          );
        } catch (error) {
          // A row the database refuses is a bug: `internal_error`, not retried.
          if (error instanceof StoreError && error.kind === 'rejected') {
            refuse('internal_error', undefined, error);
          }
          if (tries === 2) refuse('save_failed', SHORTLY_RETRY_AFTER_SECONDS);
        }
      }
    });
    // Migration 0003: a sixth steered row is refused inside the save, after an attempt was spent.
    if ('steerLimitReached' in result) return refuse('steer_limit_reached');
    const { row, created } = result;

    // Spec 9.2: at most 3,000 texts are kept. Best effort, after a save that created a row: a
    // failure is logged and never changes the response.
    if (created) {
      await timed('prune', async () => {
        try {
          await withinBudget(budgets.save, deadline, (signal) =>
            store.pruneArticleTexts(MAX_STORED_TEXTS, signal),
          );
          fields.prune_failed = false;
        } catch {
          fields.prune_failed = true;
        }
      });
    }

    return answer(row, created, steerIgnored);

    /**
     * A row that followed an LLM attempt: 201 when this request saved it, 200 otherwise.
     * `cached` is true only for a hit at the lookup (spec 18 item 6); `steerIgnored` is there
     * only when a steer was sent and not applied (spec 18 item 7).
     */
    function answer(summaryRow: SummaryRow, isNew: boolean, ignored: boolean) {
      const body: SummarizeSuccess = { summary: summaryRow, cached: false, requestId };
      if (ignored) body.steerIgnored = true;
      return { status: isNew ? 201 : 200, body, outcome: isNew ? 'created' : 'lost_race' };
    }
  }

  /** A database call within the early budget. A timeout or an outage fails closed. */
  async function inStage<T>(
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    try {
      return await withinBudget(budgets.doorLookupLimits, signal, work);
    } catch {
      return unavailable();
    }
  }

  /**
   * Steps 10 and 11 with the retry rule of spec 8.2: up to two retries for a 500 or a 503 (after
   * 1.5 s, then 3 s), one for output that is empty or fails validation, three attempts at most,
   * never for a timeout or a 429. Every attempt reserves a daily-cap unit first.
   */
  async function summarize(
    store: SummaryStore,
    provider: SummaryProvider,
    cap: number,
    article: { title: string; text: string; truncated: boolean },
    steer?: string,
  ): Promise<ValidSummary> {
    // One LLM stage and one count of retries for the whole submission, so the extra attempt
    // after an echo check shares the 30 s and the three attempts.
    llm ??= {
      start: deps.now(),
      signal: AbortSignal.any([deadline, AbortSignal.timeout(budgets.llm)]),
      unavailableRetries: 0,
      invalidRetries: 0,
    };
    const state = llm;
    const { start: stageStart, signal: stage } = state;
    const llmRequest = buildSummaryRequest({ ...article, steer });

    for (;;) {
      // 10. Reserve one unit, immediately before the attempt. Never refunded.
      let reservation;
      try {
        reservation = await withinBudget(budgets.reservation, deadline, (signal) =>
          store.reserveAttempt(cap, signal),
        );
      } catch {
        return unavailable();
      }
      if (!reservation.allowed) {
        return refuse('daily_cap_reached', reservation.retryAfterSeconds);
      }

      // 11. One attempt, recorded by hand above the seam (spec 10.5): local validation decides
      // whether it succeeded, and the tokens come from the seam's usage.
      fields.attempts += 1;
      const attemptStart = deps.now();
      let failure: ProviderError;
      let usage: SummaryResult['usage'];
      try {
        const result = await provider.summarize(llmRequest, stage);
        usage = result.usage;
        const checked = validateSummary(result.output, article.text);
        if (checked.ok) {
          recordAttempt(attemptStart, usage, null);
          return checked.summary;
        }
        failure = new ProviderError('invalid_output');
      } catch (error) {
        // The seam throws only `ProviderError`; anything else is treated as a provider fault.
        failure = error instanceof ProviderError ? error : new ProviderError('unavailable');
      }
      recordAttempt(attemptStart, usage, failure.kind);

      switch (failure.kind) {
        case 'timeout':
          return refuse('llm_timeout');
        case 'rate_limited':
          return refuse('llm_busy', LLM_BUSY_RETRY_AFTER_SECONDS);
        case 'daily_quota':
          // The day of this reservation is closed, so a late error cannot close tomorrow.
          try {
            await withinBudget(budgets.reservation, deadline, (signal) =>
              store.exhaustDailyCap(reservation.windowStart, cap, signal),
            );
          } catch {
            // The answer is the same either way.
          }
          return refuse('llm_quota_exhausted', reservation.retryAfterSeconds);
        case 'misconfigured':
          return refuse('llm_failed');
        case 'invalid_output':
          if (state.invalidRetries >= INVALID_OUTPUT_RETRIES || fields.attempts >= MAX_ATTEMPTS) {
            return refuse('llm_invalid_output');
          }
          state.invalidRetries += 1;
          break;
        case 'unavailable': {
          const retryable = failure.status === 500 || failure.status === 503;
          const delay = UNAVAILABLE_RETRY_DELAYS_MS[state.unavailableRetries];
          if (!retryable || delay === undefined || fields.attempts >= MAX_ATTEMPTS) {
            return refuse('llm_failed');
          }
          // A wait that would outlast the LLM stage's budget is not started.
          if (deps.now() - stageStart + delay >= budgets.llm) return refuse('llm_failed');
          state.unavailableRetries += 1;
          try {
            await deps.sleep(delay, stage);
          } catch {
            return refuse('llm_failed');
          }
          break;
        }
      }
    }

    /** One attempt event: `gemini_summary_success`, or `_failure` with its kind. */
    function recordAttempt(
      from: number,
      usage: SummaryResult['usage'],
      errorKind: ProviderError['kind'] | null,
    ) {
      const properties = {
        ...serverProperties(),
        provider: provider.name,
        model: provider.model,
        attempt: fields.attempts,
        success: errorKind === null,
        duration_ms: Math.round(deps.now() - from),
        truncated: article.truncated,
        input_tokens: usage?.inputTokens ?? null,
        output_tokens: usage?.outputTokens ?? null,
        has_steer: steer !== undefined,
      };
      record(
        errorKind === null
          ? buildEvent('gemini_summary_success', properties)
          : buildEvent('gemini_summary_failure', { ...properties, error_kind: errorKind }),
      );
    }
  }
}

/** The request body, once it has passed the door. */
type DoorBody = { url: string; steer?: string };

/**
 * Step 1, the door: method, content type, body size, origin; then a JSON object with a string
 * `url` and, if present, a string `steer`. The parsed object goes to `onBody` first, for the
 * browser's ids (spec 10.3), which never refuse anything; any other field is ignored.
 */
async function readDoor(
  request: Request,
  onBody: (body: Record<string, unknown>) => void,
): Promise<DoorBody> {
  if (request.method !== 'POST') refuse('invalid_request');

  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') refuse('invalid_request');

  const length = request.headers.get('content-length');
  if (length !== null && !(Number(length) <= MAX_BODY_BYTES)) refuse('invalid_request');

  // An absent Origin is allowed; one that names another host is refused.
  const origin = request.headers.get('origin');
  const ownHost = new URL(request.url).host;
  if (origin !== null && (!URL.canParse(origin) || new URL(origin).host !== ownHost)) {
    refuse('forbidden_origin');
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site') refuse('forbidden_origin');

  const raw = await readCapped(request);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return refuse('invalid_request');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refuse('invalid_request');
  }
  onBody(body as Record<string, unknown>);
  const { url, steer } = body as Record<string, unknown>;
  if (typeof url !== 'string') return refuse('invalid_request');
  if (steer !== undefined && typeof steer !== 'string') return refuse('invalid_request');
  return { url, steer };
}

/** The body as UTF-8 text, refused past 4 KB whatever `Content-Length` said. */
async function readCapped(request: Request): Promise<string> {
  if (request.body === null) return refuse('invalid_request');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return refuse('invalid_request');
    }
    chunks.push(value);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    return refuse('invalid_request');
  }
}

/**
 * Spec 6.7, for a submission that carried a steer, after the output passed validation:
 * `flag_false` when the model set `steer_applied` false; `echo` when it set it true but the echo
 * check fired; `applied` only when the flag is true and the echo check passed. So an applied
 * steer always has a steer and a passed echo check.
 */
function steerOutcome(
  steer: string,
  summary: ValidSummary,
  article: { title: string; text: string },
): 'applied' | 'flag_false' | 'echo' {
  if (!summary.steerApplied) return 'flag_false';
  return echoCheckFires({ steer, summary, article }) ? 'echo' : 'applied';
}
