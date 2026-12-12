import 'server-only';

import { DEFAULT_MODEL, DEFAULT_PROVIDER, isKnownProvider } from '../llm/registry';

/**
 * The one module that reads the summary route's environment (names fixed by .env.example). A
 * missing or malformed server variable makes `readServerConfig` return `null`, and the route
 * answers `service_unavailable`: it fails closed and never shows a crash page.
 */
export type ServerConfig = {
  supabaseUrl: string;
  supabaseSecretKey: string;
  llmProvider: string;
  llmModel: string;
  geminiApiKey: string | undefined;
  dailyRequestCap: number;
  ipHashSecret: string;
};

type Env = Record<string, string | undefined>;

function present(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function readServerConfig(env: Env = process.env): ServerConfig | null {
  const supabaseUrl = present(env.NEXT_PUBLIC_SUPABASE_URL);
  const supabaseSecretKey = present(env.SUPABASE_SECRET_KEY);
  const ipHashSecret = present(env.IP_HASH_SECRET);
  const llmProvider = present(env.LLM_PROVIDER) ?? DEFAULT_PROVIDER;
  const llmModel = present(env.LLM_MODEL) ?? DEFAULT_MODEL;
  const geminiApiKey = present(env.GEMINI_API_KEY);
  const cap = present(env.DAILY_REQUEST_CAP);

  if (!supabaseUrl || !URL.canParse(supabaseUrl)) return null;
  if (!supabaseSecretKey || !ipHashSecret) return null;
  if (!isKnownProvider(llmProvider)) return null;
  if (llmProvider === 'gemini' && !geminiApiKey) return null;
  // A whole number, 0 or more. 0 is the kill switch (spec 6.8).
  if (cap === undefined || !/^\d+$/.test(cap)) return null;
  const dailyRequestCap = Number(cap);
  if (!Number.isSafeInteger(dailyRequestCap)) return null;

  return {
    supabaseUrl,
    supabaseSecretKey,
    llmProvider,
    llmModel,
    geminiApiKey,
    dailyRequestCap,
    ipHashSecret,
  };
}
