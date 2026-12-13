import 'server-only';

import type { ServerEvent } from '../analytics/deliver';
import { buildEvent, type Environment, type EventInput } from '../analytics/events';
import { identityFrom, serverIdentity, type Identity } from '../analytics/identity';
import { withinBudget } from '../http/budget';
import { passDoor } from '../http/door';
import {
  DOOR_LOOKUP_LIMITS_MS,
  FOLLOW_UP_DEADLINE_MS,
  LLM_STAGE_MS,
  QUESTIONS_PER_IP_PER_HOUR,
  RESERVATION_MS,
  SHORTLY_RETRY_AFTER_SECONDS,
} from '../llm/limits';
import { buildFollowUpRequest } from '../llm/messages';
import type { LlmProvider } from '../llm/provider';
import { attemptWithRetries, startStage, type AttemptRecord } from '../llm/retry';
import { validateAnswer } from '../llm/validate';
import { isRefusedRegion } from '../region';
import { clientNetwork, hashNetwork } from '../summarize/ip';
import type { FollowUpSuccess } from './api';
import { followUpFailureResponse, type FollowUpFailure, type FollowUpFailureCode } from './errors';
import { buildFollowUpLogLine, type FollowUpLogFields, type FollowUpStep } from './log';
import { judgeQuestion } from './question';
import type { FollowUpStore } from './store';

/** What needs the server's configuration. Null when a server variable is missing. */
export type FollowUpBackend = {
  store: FollowUpStore;
  provider: LlmProvider;
  dailyRequestCap: number;
  /** The daily share of spec 7.2, from `FOLLOWUP_DAILY_SHARE`. */
  followUpDailyShare: number;
  ipHashSecret: string;
};

/** Everything the follow-up route depends on, so a test can run it with fakes. */
export type FollowUpDeps = {
  backend: FollowUpBackend | null;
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
  /** Spec 7.2's budgets; a test may shorten them. */
  budgets?: Partial<typeof BUDGETS>;
};

/**
 * Spec 7.2: 30 s for the LLM stage (20 s per attempt, in the provider), an internal deadline of
 * 35 s. The door, the limits and the load share the summary route's 3 s, and a reservation its
 * 1 s (the builder's reading: spec 7.2 gives no figure for them).
 */
const BUDGETS = {
  deadline: FOLLOW_UP_DEADLINE_MS,
  doorLimitsLoad: DOOR_LOOKUP_LIMITS_MS,
  reservation: RESERVATION_MS,
  llm: LLM_STAGE_MS,
};

/** A failure that ends the request. Thrown inside the flow, answered by the handler. */
class Refusal extends Error {
  constructor(readonly failure: FollowUpFailure) {
    super(failure.code);
  }
}
const refuse = (code: FollowUpFailureCode, retryAfterSeconds?: number): never => {
  throw new Refusal({ code, retryAfterSeconds });
};
/** The database could not be reached: fail closed. */
const unavailable = (): never => refuse('service_unavailable', SHORTLY_RETRY_AFTER_SECONDS);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `POST /api/follow-up`: the steps of spec 7.1, in order. Answers every request, success or
 * failure, with `X-Request-Id` and `Cache-Control: no-store`, writes exactly one log line, and
 * saves nothing. The outcome of the request is decided in one place, below, where the log line is
 * written.
 */
export async function handleFollowUp(request: Request, deps: FollowUpDeps): Promise<Response> {
  const budgets = { ...BUDGETS, ...deps.budgets };
  const startedAt = deps.now();
  const wallClock = deps.wallClock ?? Date.now;
  const requestId = deps.newRequestId();
  /** The server's until the body is read; the browser's when it sent good ids (spec 10.3). */
  let identity: Identity = serverIdentity(requestId);
  const deadline = AbortSignal.timeout(budgets.deadline);
  const durations: Partial<Record<FollowUpStep, number>> = {};
  const fields: FollowUpLogFields = {
    request_id: requestId,
    outcome_code: 'internal_error',
    status: 500,
    provider: deps.backend?.provider.name ?? null,
    model: deps.backend?.provider.model ?? null,
    attempts: 0,
    truncated: null,
    durations_ms: durations,
  };

  /** Times one step into the log line's durations. */
  async function timed<T>(step: FollowUpStep, work: () => Promise<T> | T): Promise<T> {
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

  // The one place where the route's outcome is decided.
  let response: Response;
  try {
    const { body, outcome } = await run();
    fields.outcome_code = outcome;
    response = Response.json(body, {
      status: 200,
      headers: { 'X-Request-Id': requestId, 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    // Anything not foreseen is `internal_error`; the error itself is never logged.
    const failure: FollowUpFailure =
      error instanceof Refusal ? error.failure : { code: 'internal_error' };
    fields.outcome_code = failure.code;
    response = followUpFailureResponse(failure, requestId);
  }
  fields.status = response.status;
  deps.log(buildFollowUpLogLine(fields));
  recordTerminal(response.status);
  return response;

  /**
   * The one terminal event of this response (spec 10.1, 10.2). Nothing of the question, the
   * answer or the summary's id: none of them has a property in the schema.
   */
  function recordTerminal(status: number) {
    const ms = (step: FollowUpStep) => durations[step] ?? null;
    const properties: EventInput<'followup_request_failure'> = {
      ...serverProperties(),
      outcome_code: fields.outcome_code,
      http_status: status,
      attempts: fields.attempts,
      truncated: fields.truncated,
      duration_ms: Math.round(deps.now() - startedAt),
      limits_ms: ms('limits'),
      lookup_ms: ms('load'),
      llm_ms: ms('llm'),
      provider: fields.provider,
      model: fields.model,
    };
    record(
      buildEvent(
        status === 200 ? 'followup_request_success' : 'followup_request_failure',
        properties,
      ),
    );
  }

  /** One attempt event: `gemini_followup_success`, or `_failure` with its kind. */
  function recordAttempt(
    provider: LlmProvider,
    truncated: boolean,
    { attempt, durationMs, usage, errorKind }: AttemptRecord,
  ) {
    const properties = {
      ...serverProperties(),
      provider: provider.name,
      model: provider.model,
      attempt,
      success: errorKind === null,
      duration_ms: durationMs,
      truncated,
      input_tokens: usage?.inputTokens ?? null,
      output_tokens: usage?.outputTokens ?? null,
    };
    record(
      errorKind === null
        ? buildEvent('gemini_followup_success', properties)
        : buildEvent('gemini_followup_failure', { ...properties, error_kind: errorKind }),
    );
  }

  async function run(): Promise<{ body: FollowUpSuccess; outcome: 'answered' | 'not_answered' }> {
    // The door, the limits and the load share one budget.
    const early = AbortSignal.any([deadline, AbortSignal.timeout(budgets.doorLimitsLoad)]);

    // 1. Door.
    // The browser's ids are read as soon as there is a body (spec 10.3).
    const { summaryId, question: typed } = await timed('door', () =>
      readDoor(request, early, (raw) => (identity = identityFrom(raw, requestId))),
    );

    // Missing server configuration fails closed, before anything is charged.
    const backend = deps.backend ?? unavailable();
    const { store, provider, dailyRequestCap: cap, followUpDailyShare: share } = backend;

    // 2. Validate: the question is normalized like a steer, 1 to 300 characters, one line.
    const judged = judgeQuestion(typed);
    if (!judged.ok) return refuse('invalid_question');
    const question = judged.question;

    // 3. Regional check (spec 6.9). There is no free path: every question means an LLM call.
    if (isRefusedRegion(request.headers)) refuse('region_unavailable');

    // 4. Per-IP limit for questions, charged and never refunded, and a read of the daily cap and
    // the daily share.
    const network = clientNetwork(request.headers, deps.environment);
    if (network === null) return unavailable();
    const ipHash = hashNetwork(network, backend.ipHashSecret);
    const limits = await timed('limits', () =>
      inStage(early, (signal) =>
        store.preflightQuestion(ipHash, QUESTIONS_PER_IP_PER_HOUR, cap, share, signal),
      ),
    );
    if (limits.outcome === 'ip_limited') return refuse('rate_limited', limits.retryAfterSeconds);
    if (limits.outcome === 'cap_reached') {
      return refuse('daily_cap_reached', limits.retryAfterSeconds);
    }
    if (limits.outcome === 'share_reached') {
      return refuse('followup_cap_reached', limits.retryAfterSeconds);
    }

    // 5. Load the summary (404 when gone) and the URL's stored text (422 when gone). The page is
    // never fetched again for a question: this route has no fetch at all.
    const article = await timed('load', async () => {
      const url = await inStage(early, (signal) => store.loadSummaryUrl(summaryId, signal));
      if (url === null) return refuse('summary_not_found');
      const text = await inStage(early, (signal) => store.readArticleText(url, signal));
      if (text === null) return refuse('text_unavailable');
      return text;
    });
    fields.truncated = article.truncated;

    // 6 and 7. Reserve one unit against both the daily share and the daily cap before each
    // attempt, then the LLM call, with the summary flow's retry rule.
    const stage = startStage(deps.now(), deadline, budgets.llm);
    const result = await timed('llm', async () => {
      try {
        return await attemptWithRetries({
          stage,
          provider,
          request: buildFollowUpRequest({ ...article, question }),
          budgetMs: budgets.llm,
          now: deps.now,
          sleep: deps.sleep,
          reserve: async () => {
            let reservation;
            try {
              reservation = await withinBudget(budgets.reservation, deadline, (signal) =>
                store.reserveQuestion(cap, share, signal),
              );
            } catch {
              return unavailable();
            }
            const { outcome, retryAfterSeconds } = reservation;
            if (outcome === 'share_reached') {
              return { ok: false, failure: { code: 'followup_cap_reached', retryAfterSeconds } };
            }
            if (outcome === 'cap_reached') {
              return { ok: false, failure: { code: 'daily_cap_reached', retryAfterSeconds } };
            }
            return { ok: true, reservation };
          },
          exhaust: (reservation) =>
            withinBudget(budgets.reservation, deadline, (signal) =>
              store.exhaustDailyCap(reservation.windowStart, cap, signal),
            ),
          validate: (output) => {
            const validated = validateAnswer(output, question);
            return validated.ok ? validated.answer : null;
          },
          onAttempt: (attempt) => recordAttempt(provider, article.truncated, attempt),
        });
      } finally {
        fields.attempts = stage.attempts;
      }
    });
    if (!result.ok) return refuse(result.failure.code, result.failure.retryAfterSeconds);

    // 8. Respond. Nothing is saved. An unanswered result has no text.
    const answer = result.value;
    return answer.answered
      ? {
          body: {
            answer: { text: answer.text, answered: true, language: answer.language },
            requestId,
          },
          outcome: 'answered',
        }
      : {
          body: { answer: { text: '', answered: false, language: answer.language }, requestId },
          outcome: 'not_answered',
        };
  }

  /** A database call within the early budget. A timeout or an outage fails closed. */
  async function inStage<T>(
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    try {
      return await withinBudget(budgets.doorLimitsLoad, signal, work);
    } catch {
      return unavailable();
    }
  }
}

/**
 * Step 1, the door the summary route stands behind (lib/http/door.ts), then a JSON object with a
 * string `summaryId` that is a UUID and a string `question`. Anything else there is malformed
 * (`invalid_request`). The parsed object goes to `onBody` first, for the browser's ids (spec
 * 10.3), which never refuse anything; any other field is ignored.
 */
async function readDoor(
  request: Request,
  early: AbortSignal,
  onBody: (body: Record<string, unknown>) => void,
): Promise<{ summaryId: string; question: string }> {
  const door = await passDoor(request, early);
  // A body still open when the early deadline passes ends as that deadline ends a load.
  if (!door.ok) return door.code === 'deadline' ? unavailable() : refuse(door.code);
  onBody(door.body);
  const { summaryId, question } = door.body;
  if (typeof summaryId !== 'string' || !UUID.test(summaryId)) return refuse('invalid_request');
  if (typeof question !== 'string') return refuse('invalid_request');
  return { summaryId: summaryId.toLowerCase(), question };
}
