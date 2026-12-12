import 'server-only';

import { countCharacters } from '../characters';
import type { Extraction } from '../extract/extract';
import type { HtmlMediaType, SafeFetch } from '../fetch/safe-fetch';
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
import { ProviderError, type SummaryProvider } from '../llm/provider';
import { validateSummary, type ValidSummary } from '../llm/validate';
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

/**
 * Step 4, the regional check of spec 6.9, belongs to issue #8. Until then this hook lets every
 * request through. It answers a failure to refuse one.
 */
export type RegionalCheck = (request: Request) => Failure | null;
export const regionalCheckNotYetBuilt: RegionalCheck = () => null;

/** Everything the summary route depends on, so a test can run it with fakes. */
export type SummarizeDeps = {
  backend: Backend | null;
  safeFetch: SafeFetch;
  /** Spec 6.6. The media type is safeFetch's: a page served as XHTML is read as XML. */
  extractArticle: (html: string, url: string, mediaType: HtmlMediaType) => Extraction;
  /** Milliseconds, for the durations and the LLM stage's budget. */
  now: () => number;
  /** Waits before a retry. Rejects when the signal fires. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Receives the one log line of the request. */
  log: (line: string) => void;
  newRequestId: () => string;
  regionalCheck?: RegionalCheck;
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

/** A failure that ends the request. Thrown inside the flow, answered by the handler. */
class Refusal extends Error {
  constructor(readonly failure: Failure) {
    super(failure.code);
  }
}
const refuse = (code: FailureCode, retryAfterSeconds?: number): never => {
  throw new Refusal({ code, retryAfterSeconds });
};
/** The database could not be reached: fail closed. */
const unavailable = (): never => refuse('service_unavailable', SHORTLY_RETRY_AFTER_SECONDS);

/**
 * `POST /api/summarize`: the steps of spec 6.2, in order. Answers every request, success or
 * failure, with `X-Request-Id`, and writes exactly one log line.
 */
export async function handleSummarize(request: Request, deps: SummarizeDeps): Promise<Response> {
  const budgets = { ...BUDGETS, ...deps.budgets };
  const requestId = deps.newRequestId();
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

  let response: Response;
  try {
    const { status, body, outcome } = await run();
    fields.outcome_code = outcome;
    response = Response.json(body, {
      status,
      headers: { 'X-Request-Id': requestId, 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    // Anything not foreseen is `internal_error`; the error itself is never logged.
    const failure: Failure = error instanceof Refusal ? error.failure : { code: 'internal_error' };
    fields.outcome_code = failure.code;
    response = failureResponse(failure, requestId);
  }
  fields.status = response.status;
  deps.log(buildLogLine(fields));
  return response;

  async function run(): Promise<{ status: number; body: SummarizeSuccess; outcome: string }> {
    // The door, the lookup, the limits and the stored-text read share one budget (spec 6.10).
    const early = AbortSignal.any([deadline, AbortSignal.timeout(budgets.doorLookupLimits)]);

    // 1. Door.
    const body = await timed('door', () => readDoor(request));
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

    // 4. Regional check (issue #8).
    const regional = (deps.regionalCheck ?? regionalCheckNotYetBuilt)(request);
    if (regional) throw new Refusal(regional);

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
      const extraction = await timed('extract', () =>
        deps.extractArticle(fetched.html, url, fetched.mediaType),
      );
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
          if (error instanceof StoreError && error.kind === 'rejected') refuse('internal_error');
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
      // The LLM stage is over (its 30 s, or the request's deadline): no further unit is reserved,
      // and the answer is the timeout's.
      if (stage.aborted || deps.now() - stageStart >= budgets.llm) return refuse('llm_timeout');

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

      // 11. One attempt.
      fields.attempts += 1;
      let failure: ProviderError;
      try {
        const result = await provider.summarize(llmRequest, stage);
        const validated = validateSummary(result.output, article.text);
        if (validated.ok) return validated.summary;
        failure = new ProviderError('invalid_output');
      } catch (error) {
        // The seam throws only `ProviderError`; anything else is treated as a provider fault.
        failure = error instanceof ProviderError ? error : new ProviderError('unavailable');
      }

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
  }
}

/** The request body, once it has passed the door. */
type DoorBody = { url: string; steer?: string };

/**
 * Step 1, the door: method, content type, body size, origin; then a JSON object with a string
 * `url` and, if present, a string `steer`. `distinctId`, `sessionId` and any other field are
 * accepted and ignored.
 */
async function readDoor(request: Request): Promise<DoorBody> {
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
 * Spec 6.7, in its order, for every valid output of a steered call:
 * 1. `echo` when the echo check fires, whatever `steer_applied` says: that output is never saved,
 *    as a steered or an ordinary row;
 * 2. otherwise `flag_false` when the model set `steer_applied` false;
 * 3. otherwise `applied`. So an applied steer always has a steer and a passed echo check.
 */
function steerOutcome(
  steer: string,
  summary: ValidSummary,
  article: { title: string; text: string },
): 'applied' | 'flag_false' | 'echo' {
  if (echoCheckFires({ steer, summary, article })) return 'echo';
  return summary.steerApplied ? 'applied' : 'flag_false';
}
