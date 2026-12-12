import { extractArticle } from '../../../lib/extract/extract';
import { safeFetch } from '../../../lib/fetch/safe-fetch';
import { createProvider } from '../../../lib/llm/registry';
import { readServerConfig } from '../../../lib/server/env';
import { createSupabaseStore } from '../../../lib/server/supabase';
import { handleSummarize, type Backend } from '../../../lib/summarize/handler';
import { setTimeout as wait } from 'node:timers/promises';

/** Spec 6.10: the platform's limit, above the internal 55 s deadline. No `runtime` export. */
export const maxDuration = 65;

function backend(): Backend | null {
  const config = readServerConfig();
  if (config === null) return null;
  return {
    store: createSupabaseStore({ url: config.supabaseUrl, secretKey: config.supabaseSecretKey }),
    provider: createProvider(config.llmProvider, {
      model: config.llmModel,
      geminiApiKey: config.geminiApiKey,
    }),
    dailyRequestCap: config.dailyRequestCap,
    ipHashSecret: config.ipHashSecret,
  };
}

function handle(request: Request): Promise<Response> {
  return handleSummarize(request, {
    backend: backend(),
    safeFetch,
    extractArticle,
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
