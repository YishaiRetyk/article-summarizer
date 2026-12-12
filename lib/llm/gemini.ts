import 'server-only';

import { GoogleGenAI } from '@google/genai';
import { ATTEMPT_TIMEOUT_MS, MAX_OUTPUT_TOKENS } from './limits';
import {
  ProviderError,
  type ProviderErrorKind,
  type SummaryProvider,
  type SummaryRequest,
} from './provider';

/**
 * The Gemini adapter: one attempt is one `interactions.create` call, as Appendix B ran it, with
 * the SDK's retries off and the 20 s of spec 8.2. Option names read from the installed 3.9.0
 * package's types: `timeout_ms` and `retries` are request options; `signal` is a `RequestInit`
 * field of the same options; `automatic_continuation` is a parameter of the call.
 */
export function createGeminiProvider(options: { apiKey: string | undefined; model: string }) {
  const { apiKey, model } = options;
  let client: GoogleGenAI | undefined;

  const provider: SummaryProvider = {
    name: 'gemini',
    model,
    async summarize(request: SummaryRequest, signal: AbortSignal) {
      if (!apiKey) throw new ProviderError('misconfigured');
      client ??= new GoogleGenAI({ apiKey });

      // The SDK lets a signal take precedence over `timeout_ms`, so the attempt's own 20 s is
      // folded into the signal as well.
      const attemptSignal = AbortSignal.any([signal, AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)]);
      let interaction;
      try {
        interaction = await client.interactions.create(
          {
            model,
            system_instruction: request.systemInstruction,
            input: request.userMessage,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: request.schema,
            },
            generation_config: { max_output_tokens: MAX_OUTPUT_TOKENS },
            store: false,
            automatic_continuation: false,
          },
          { timeout_ms: ATTEMPT_TIMEOUT_MS, retries: { strategy: 'none' }, signal: attemptSignal },
        );
      } catch (error) {
        throw new ProviderError(...classify(error, attemptSignal));
      }

      const text = interaction.output_text;
      if (typeof text !== 'string' || text.trim() === '') throw new ProviderError('invalid_output');
      let output: unknown;
      try {
        output = JSON.parse(text);
      } catch {
        throw new ProviderError('invalid_output');
      }
      const usage = interaction.usage;
      return {
        output,
        usage: { inputTokens: usage?.total_input_tokens, outputTokens: usage?.total_output_tokens },
      };
    },
  };
  return provider;
}

const TIMEOUT_ERROR_NAMES = new Set([
  'AbortError',
  'TimeoutError',
  'APIUserAbortError',
  'APIConnectionTimeoutError',
  'RequestAbortedError',
  'RequestTimeoutError',
]);

/**
 * Maps whatever the SDK threw to a kind (spec 8.1, 8.2, Appendix B). The SDK's error classes are
 * not exported, so they are recognised by their fields: `status`, and the error body's `code`,
 * which may sit at `error.code` or `error.error.code`.
 */
export function classify(error: unknown, signal: AbortSignal): [ProviderErrorKind, number?] {
  if (signal.aborted) return ['timeout'];
  const fields = (error ?? {}) as { name?: unknown; status?: unknown; error?: unknown };
  if (typeof fields.name === 'string' && TIMEOUT_ERROR_NAMES.has(fields.name)) return ['timeout'];

  const status = typeof fields.status === 'number' ? fields.status : undefined;
  if (status === 429) {
    return errorCode(fields.error) === 'quota_exceeded'
      ? ['daily_quota', 429]
      : ['rate_limited', 429];
  }
  if (status === 500 || status === 503) return ['unavailable', status];
  if (status === 401 || status === 403) return ['misconfigured', status];
  // A failed connection has no status; another 5xx is the provider's trouble too. Both are
  // `unavailable`, but only a 500 or a 503 is retried (spec 8.2): the flow reads the status.
  if (status === undefined || status >= 500) return ['unavailable', status];
  // Any other 4xx means the request itself is wrong: a configuration fault, never retried.
  return ['misconfigured', status];
}

function errorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { code, error } = body as { code?: unknown; error?: unknown };
  if (typeof code === 'string') return code;
  if (typeof error === 'object' && error !== null) {
    const inner = (error as { code?: unknown }).code;
    if (typeof inner === 'string') return inner;
  }
  return undefined;
}
