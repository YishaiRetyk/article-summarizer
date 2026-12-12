import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const create = vi.fn();
const constructed: unknown[] = [];
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    interactions = { create };
    constructor(options: unknown) {
      constructed.push(options);
    }
  },
}));

import { createGeminiProvider } from './gemini';
import { buildSummaryRequest } from './messages';
import { ProviderError } from './provider';
import { SUMMARY_SCHEMA, SUMMARY_SYSTEM_INSTRUCTION } from './prompts';

const request = buildSummaryRequest({ title: 'T', text: 'Body.', truncated: false });
const output = { language: 'en', steer_applied: false, takeaway: 't', key_points: ['a', 'b', 'c'] };

/** An error shaped as the SDK 3.9.0 throws one: a class name, `status`, and the parsed body. */
function sdkError(name: string, status?: number, body?: object) {
  return Object.assign(new Error(`${status} error`), { name, status, error: body });
}

async function failure(thrown: unknown, signal = new AbortController().signal) {
  create.mockRejectedValueOnce(thrown);
  const provider = createGeminiProvider({ apiKey: 'test-key', model: 'gemini-3.5-flash-lite' });
  try {
    await provider.summarize(request, signal);
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderError);
    const { kind, status } = error as ProviderError;
    return { kind, status };
  }
  throw new Error('no error was thrown');
}

beforeEach(() => {
  create.mockReset();
  constructed.length = 0;
});

describe('The Gemini adapter: the call of Appendix B', () => {
  test('one call, exactly as Appendix B, with 20 s, retries off and the signal', async () => {
    create.mockResolvedValueOnce({
      output_text: JSON.stringify(output),
      usage: { total_input_tokens: 2_200, total_output_tokens: 120 },
    });
    const provider = createGeminiProvider({ apiKey: 'test-key', model: 'gemini-3.5-flash-lite' });
    const controller = new AbortController();
    const result = await provider.summarize(request, controller.signal);

    expect(result).toEqual({ output, usage: { inputTokens: 2_200, outputTokens: 120 } });
    expect(constructed).toEqual([{ apiKey: 'test-key' }]);
    expect(create).toHaveBeenCalledTimes(1);
    const [params, options] = create.mock.calls[0];
    expect(params).toEqual({
      model: 'gemini-3.5-flash-lite',
      system_instruction: SUMMARY_SYSTEM_INSTRUCTION,
      input: request.userMessage,
      response_format: { type: 'text', mime_type: 'application/json', schema: SUMMARY_SCHEMA },
      generation_config: { max_output_tokens: 1024 },
      store: false,
      automatic_continuation: false,
    });
    expect(options).toMatchObject({ timeout_ms: 20_000, retries: { strategy: 'none' } });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    // The route's signal reaches the call.
    controller.abort();
    expect(options.signal.aborted).toBe(true);
  });

  test('the model comes from the provider settings', async () => {
    create.mockResolvedValueOnce({ output_text: JSON.stringify(output) });
    await createGeminiProvider({ apiKey: 'k', model: 'another-model' }).summarize(
      request,
      new AbortController().signal,
    );
    expect(create.mock.calls[0][0].model).toBe('another-model');
  });
});

describe('The Gemini adapter: errors map to the six kinds', () => {
  test('a 429 with quota_exceeded is daily_quota', async () => {
    expect(
      await failure(sdkError('RateLimitError', 429, { error: { code: 'quota_exceeded' } })),
    ).toEqual({
      kind: 'daily_quota',
      status: 429,
    });
    expect(await failure(sdkError('RateLimitError', 429, { code: 'quota_exceeded' }))).toEqual({
      kind: 'daily_quota',
      status: 429,
    });
  });

  test('any other 429 is rate_limited, including one with no recognizable code', async () => {
    for (const body of [
      { error: { code: 'rate_limit_exceeded' } },
      { error: { code: 'too_many_requests' } },
      undefined,
      { message: 'slow down' },
    ]) {
      expect(await failure(sdkError('RateLimitError', 429, body))).toEqual({
        kind: 'rate_limited',
        status: 429,
      });
    }
  });

  test('a 500 or a 503 is unavailable, with its status', async () => {
    expect(
      await failure(
        sdkError('InternalServerError', 503, { error: { code: 'service_unavailable' } }),
      ),
    ).toEqual({
      kind: 'unavailable',
      status: 503,
    });
    expect(await failure(sdkError('InternalServerError', 500))).toEqual({
      kind: 'unavailable',
      status: 500,
    });
  });

  test('a timeout or an abort is timeout', async () => {
    expect(await failure(sdkError('APIConnectionTimeoutError'))).toEqual({ kind: 'timeout' });
    expect(await failure(sdkError('APIUserAbortError'))).toEqual({ kind: 'timeout' });
    expect(await failure(new DOMException('aborted', 'AbortError'))).toEqual({ kind: 'timeout' });
    const controller = new AbortController();
    controller.abort();
    expect(await failure(new Error('anything'), controller.signal)).toEqual({ kind: 'timeout' });
  });

  test('a 403 is misconfigured, and so is a 401', async () => {
    expect(await failure(sdkError('PermissionDeniedError', 403))).toEqual({
      kind: 'misconfigured',
      status: 403,
    });
    expect(await failure(sdkError('AuthenticationError', 401))).toEqual({
      kind: 'misconfigured',
      status: 401,
    });
  });

  test('a missing key is misconfigured, and no call is made', async () => {
    for (const apiKey of [undefined, '']) {
      const provider = createGeminiProvider({ apiKey, model: 'm' });
      await expect(provider.summarize(request, new AbortController().signal)).rejects.toEqual(
        new ProviderError('misconfigured'),
      );
    }
    expect(create).not.toHaveBeenCalled();
  });

  test('another 4xx is misconfigured; a failed connection or another 5xx is unavailable', async () => {
    expect(await failure(sdkError('BadRequestError', 400))).toEqual({
      kind: 'misconfigured',
      status: 400,
    });
    expect(await failure(sdkError('APIConnectionError'))).toEqual({ kind: 'unavailable' });
    expect(await failure(sdkError('APIError', 502))).toEqual({ kind: 'unavailable', status: 502 });
  });

  test('empty or unparsable output is invalid_output', async () => {
    for (const answer of [
      { output_text: '' },
      { output_text: '  ' },
      {},
      { output_text: '{"a":' },
    ]) {
      create.mockResolvedValueOnce(answer);
      const provider = createGeminiProvider({ apiKey: 'k', model: 'm' });
      await expect(provider.summarize(request, new AbortController().signal)).rejects.toMatchObject(
        {
          kind: 'invalid_output',
        },
      );
    }
  });

  test("a ProviderError keeps nothing of the provider's message", async () => {
    create.mockRejectedValueOnce(
      sdkError('InternalServerError', 503, { error: { message: 'secret detail' } }),
    );
    const provider = createGeminiProvider({ apiKey: 'k', model: 'm' });
    const error = await provider.summarize(request, new AbortController().signal).catch((e) => e);
    expect(error.message).toBe('unavailable');
  });
});
