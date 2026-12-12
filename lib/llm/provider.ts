/**
 * The provider seam of spec 8.1. One call is one attempt. Shared code above the seam builds the
 * messages, validates the output and owns the retry, so the quota rules cannot vary by provider.
 */

/** What a summary is made from, after the preparation of spec 8.2. */
export type SummaryInput = {
  title?: string;
  text: string;
  truncated: boolean;
  /** The normalized steer, when the submission carried one. */
  steer?: string;
};

/** The messages of Appendix A.1 and A.2, built above the seam. */
export type SummaryRequest = {
  systemInstruction: string;
  userMessage: string;
  schema: Record<string, unknown>;
};

export type SummaryResult = {
  /** The parsed JSON, unvalidated. */
  output: unknown;
  usage?: { inputTokens?: number; outputTokens?: number };
};

export interface SummaryProvider {
  /** The provider's name, as `LLM_PROVIDER` names it. Logged. */
  readonly name: string;
  /** The model, as `LLM_MODEL` names it. Logged. */
  readonly model: string;
  /** One attempt. Throws a `ProviderError` and nothing else. */
  summarize(request: SummaryRequest, signal: AbortSignal): Promise<SummaryResult>;
}

export type ProviderErrorKind =
  'daily_quota' | 'rate_limited' | 'timeout' | 'unavailable' | 'invalid_output' | 'misconfigured';

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  /** The HTTP status, when the provider answered with one. The retry rule reads it. */
  readonly status: number | undefined;

  constructor(kind: ProviderErrorKind, status?: number) {
    // The message is the kind alone: nothing from the provider's answer is kept.
    super(kind);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = status;
  }
}
