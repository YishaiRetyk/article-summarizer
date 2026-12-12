import { handleFollowUp, type FollowUpBackend } from '../../../lib/follow-up/handler';
import { createProvider } from '../../../lib/llm/registry';
import { readServerConfig } from '../../../lib/server/env';
import { createSupabaseStore } from '../../../lib/server/supabase';
import { setTimeout as wait } from 'node:timers/promises';

/** Spec 7.2: the platform's limit, above the internal 35 s deadline. No `runtime` export. */
export const maxDuration = 45;

function backend(): FollowUpBackend | null {
  const config = readServerConfig();
  if (config === null || config.followUpDailyShare === null) return null;
  return {
    store: createSupabaseStore({ url: config.supabaseUrl, secretKey: config.supabaseSecretKey }),
    provider: createProvider(config.llmProvider, {
      model: config.llmModel,
      geminiApiKey: config.geminiApiKey,
    }),
    dailyRequestCap: config.dailyRequestCap,
    followUpDailyShare: config.followUpDailyShare,
    ipHashSecret: config.ipHashSecret,
  };
}

function handle(request: Request): Promise<Response> {
  return handleFollowUp(request, {
    backend: backend(),
    now: () => performance.now(),
    sleep: (ms, signal) => wait(ms, undefined, { signal }),
    log: (line) => console.log(line),
    newRequestId: () => crypto.randomUUID(),
  });
}

export const POST = handle;
// Every other method is refused at the door with the route's own JSON, not the framework's page.
export const GET = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
