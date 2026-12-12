import { ProviderError, type LlmProvider, type LlmRequest, type LlmResult } from './provider';

/** One scripted attempt: an output to return (with the seam's usage, if any), or a failure. */
export type FakeStep =
  | { output: unknown; usage?: LlmResult['usage'] }
  | { fail: ProviderError }
  /** Waits until the attempt's signal fires, as a hung provider would, then fails as a timeout. */
  | { hang: true };

/**
 * The fake provider for tests: plays its steps in order, one per attempt, and records every
 * request it was given. The last step repeats when the script runs out.
 */
export function createFakeProvider(steps: FakeStep[], model = 'fake-model') {
  const requests: LlmRequest[] = [];
  const provider: LlmProvider & { requests: LlmRequest[] } = {
    name: 'fake',
    model,
    requests,
    async generate(request, signal): Promise<LlmResult> {
      requests.push(request);
      const step = steps[Math.min(requests.length - 1, steps.length - 1)];
      if ('fail' in step) throw step.fail;
      if ('hang' in step) {
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        throw new ProviderError('timeout');
      }
      const result: LlmResult = { output: structuredClone(step.output) };
      if (step.usage) result.usage = step.usage;
      return result;
    },
  };
  return provider;
}
