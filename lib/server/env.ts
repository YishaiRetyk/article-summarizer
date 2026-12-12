import 'server-only';

import { environmentFrom, type Environment } from '../analytics/events';
import { DEFAULT_MODEL, DEFAULT_PROVIDER, isKnownProvider } from '../llm/registry';

/**
 * The one module that reads the routes' environment (names fixed by .env.example). A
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
  /**
   * `FOLLOWUP_DAILY_SHARE`: the part of the daily cap that follow-up questions may use (spec 7.2).
   * Null when missing or malformed: only the follow-up route needs it, and it then fails closed.
   */
  followUpDailyShare: number | null;
  ipHashSecret: string;
};

type Env = Record<string, string | undefined>;

/** A whole number, 0 or more, or null. */
function wholeNumber(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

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
  const dailyRequestCap = wholeNumber(cap);
  if (dailyRequestCap === null) return null;

  return {
    supabaseUrl,
    supabaseSecretKey,
    llmProvider,
    llmModel,
    geminiApiKey,
    dailyRequestCap,
    followUpDailyShare: wholeNumber(present(env.FOLLOWUP_DAILY_SHARE)),
    ipHashSecret,
  };
}

/** What the route needs to send its events (spec 10.5). Every part may be missing. */
export type AnalyticsConfig = {
  /** The PostHog project token. Without one nothing is sent (local runs, CI). */
  token: string | undefined;
  host: string | undefined;
  environment: Environment;
};

export function readAnalyticsConfig(env: Env = process.env): AnalyticsConfig {
  const environment = environmentFrom(
    present(env.NEXT_PUBLIC_VERCEL_ENV) ?? present(env.VERCEL_ENV),
  );
  // A local run sends nothing unless opted in.
  const optedIn = environment !== 'development' || env.NEXT_PUBLIC_POSTHOG_IN_DEVELOPMENT === '1';
  return {
    token: optedIn ? present(env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN) : undefined,
    host: present(env.NEXT_PUBLIC_POSTHOG_HOST),
    environment,
  };
}
