import 'server-only';

import { createGeminiProvider } from './gemini';
import type { SummaryProvider } from './provider';

/** What a provider may read from the server configuration. */
export type ProviderSettings = { model: string; geminiApiKey: string | undefined };

/**
 * The static map of spec 8.1: `LLM_PROVIDER` picks the entry, `LLM_MODEL` the model. The fake
 * is not here: it is for tests, which build it themselves.
 */
const PROVIDERS: Record<string, (settings: ProviderSettings) => SummaryProvider> = {
  gemini: ({ model, geminiApiKey }) => createGeminiProvider({ apiKey: geminiApiKey, model }),
};

export const DEFAULT_PROVIDER = 'gemini';
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

export function isKnownProvider(name: string): boolean {
  return Object.hasOwn(PROVIDERS, name);
}

/** The provider for a name from the map. Throws for a name the map does not hold. */
export function createProvider(name: string, settings: ProviderSettings): SummaryProvider {
  if (!isKnownProvider(name)) throw new Error('unknown LLM provider');
  return PROVIDERS[name](settings);
}
