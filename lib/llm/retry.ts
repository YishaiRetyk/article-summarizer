import {
  INVALID_OUTPUT_RETRIES,
  LLM_BUSY_RETRY_AFTER_SECONDS,
  MAX_ATTEMPTS,
  UNAVAILABLE_RETRY_DELAYS_MS,
} from './limits';
import {
  ProviderError,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type ProviderErrorKind,
} from './provider';

/**
 * The retry rule of spec 8.2, shared by both routes so that it cannot vary between them: up to
 * two retries for a 500 or a 503 (after 1.5 s, then 3 s), one for output that is empty or fails
 * validation, three attempts at most, never for a timeout or a 429. Every attempt reserves first;
 * what a reservation charges is the route's (spec 6.2 step 10, 7.1 step 6).
 */

/** The LLM failures both error maps share, by code. */
export type LlmFailureCode =
  'llm_timeout' | 'llm_busy' | 'llm_quota_exhausted' | 'llm_failed' | 'llm_invalid_output';

/** A failure that ends the LLM stage: an LLM failure, or the reservation's own refusal. */
export type StageFailure<C extends string> = {
  code: C | LlmFailureCode;
  retryAfterSeconds?: number;
};

/**
 * One attempt, as it ended: its number, how long it took, the seam's usage, and the error's kind
 * (null when the output passed validation). The routes record each one as an event (spec 10.5).
 */
export type AttemptRecord = {
  attempt: number;
  durationMs: number;
  usage: LlmResult['usage'];
  errorKind: ProviderErrorKind | null;
};

/** A reservation the route made before one attempt. */
export type Reservation = { windowStart: string; retryAfterSeconds: number };

/**
 * One LLM stage of one request: its start, its signal (the stage's budget or the request's
 * deadline, whichever fires first), and the attempts and retries spent so far. The summary route
 * keeps one for the whole submission, so the extra attempt after an ignored steer shares them.
 */
export type LlmStage = {
  start: number;
  signal: AbortSignal;
  attempts: number;
  unavailableRetries: number;
  invalidRetries: number;
};

export function startStage(now: number, deadline: AbortSignal, budgetMs: number): LlmStage {
  return {
    start: now,
    signal: AbortSignal.any([deadline, AbortSignal.timeout(budgetMs)]),
    attempts: 0,
    unavailableRetries: 0,
    invalidRetries: 0,
  };
}

export type AttemptsOptions<T, C extends string> = {
  stage: LlmStage;
  provider: LlmProvider;
  request: LlmRequest;
  /** The stage's budget, so a wait that would outlast it is not started. */
  budgetMs: number;
  now: () => number;
  /** Waits before a retry. Rejects when the signal fires. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /**
   * Reserves before one attempt. Answers the reservation, or the failure that refuses it. May
   * throw, which ends the request as the route decides (a database that cannot be reached).
   */
  reserve: () => Promise<
    { ok: true; reservation: Reservation } | { ok: false; failure: StageFailure<C> }
  >;
  /** A quota error closes the day of the reservation that met it (spec 6.8). Best effort. */
  exhaust: (reservation: Reservation) => Promise<void>;
  /** The validated output, or null when the output fails validation. */
  validate: (output: unknown) => T | null;
  /** Told of every attempt once it has ended, success or failure; never of a refused reservation. */
  onAttempt?: (record: AttemptRecord) => void;
};

/** Attempts until one output passes validation, or the retry rule ends the stage. */
export async function attemptWithRetries<T, C extends string>(
  options: AttemptsOptions<T, C>,
): Promise<{ ok: true; value: T } | { ok: false; failure: StageFailure<C> }> {
  const { stage, provider, request, budgetMs, now, sleep, reserve, exhaust, validate } = options;
  const ended = (from: number, usage: LlmResult['usage'], errorKind: ProviderErrorKind | null) =>
    options.onAttempt?.({
      attempt: stage.attempts,
      durationMs: Math.round(now() - from),
      usage,
      errorKind,
    });
  const fail = (code: LlmFailureCode, retryAfterSeconds?: number) => ({
    ok: false as const,
    failure: { code, retryAfterSeconds },
  });

  for (;;) {
    // The LLM stage is over (its budget, or the request's deadline): no further unit is reserved,
    // and the answer is the timeout's.
    if (stage.signal.aborted || now() - stage.start >= budgetMs) return fail('llm_timeout');

    const reserved = await reserve();
    if (!reserved.ok) return reserved;
    const { reservation } = reserved;

    stage.attempts += 1;
    // Recorded by hand, above the seam: local validation decides whether the attempt succeeded,
    // and the tokens come from the seam's usage (spec 10.5).
    const from = now();
    let failure: ProviderError;
    let usage: LlmResult['usage'];
    try {
      const result = await provider.generate(request, stage.signal);
      usage = result.usage;
      const value = validate(result.output);
      if (value !== null) {
        ended(from, usage, null);
        return { ok: true, value };
      }
      failure = new ProviderError('invalid_output');
    } catch (error) {
      // The seam throws only `ProviderError`; anything else is treated as a provider fault.
      failure = error instanceof ProviderError ? error : new ProviderError('unavailable');
    }
    ended(from, usage, failure.kind);

    switch (failure.kind) {
      case 'timeout':
        return fail('llm_timeout');
      case 'rate_limited':
        return fail('llm_busy', LLM_BUSY_RETRY_AFTER_SECONDS);
      case 'daily_quota':
        try {
          await exhaust(reservation);
        } catch {
          // The answer is the same either way.
        }
        return fail('llm_quota_exhausted', reservation.retryAfterSeconds);
      case 'misconfigured':
        // Spec 18 item 8: never retried.
        return fail('llm_failed');
      case 'invalid_output':
        if (stage.invalidRetries >= INVALID_OUTPUT_RETRIES || stage.attempts >= MAX_ATTEMPTS) {
          return fail('llm_invalid_output');
        }
        stage.invalidRetries += 1;
        break;
      case 'unavailable': {
        const retryable = failure.status === 500 || failure.status === 503;
        const delay = UNAVAILABLE_RETRY_DELAYS_MS[stage.unavailableRetries];
        if (!retryable || delay === undefined || stage.attempts >= MAX_ATTEMPTS) {
          return fail('llm_failed');
        }
        // A wait that would outlast the LLM stage's budget is not started.
        if (now() - stage.start + delay >= budgetMs) return fail('llm_failed');
        stage.unavailableRetries += 1;
        try {
          await sleep(delay, stage.signal);
        } catch {
          return fail('llm_failed');
        }
        break;
      }
    }
  }
}
