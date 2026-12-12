import { after } from 'next/server';
import { deliverEvents, type ServerEvent } from '../../../lib/analytics/deliver';
import { extractArticle } from '../../../lib/extract/extract';
import { safeFetch } from '../../../lib/fetch/safe-fetch';
import { createProvider } from '../../../lib/llm/registry';
import { readAnalyticsConfig, readServerConfig } from '../../../lib/server/env';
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
  const analytics = readAnalyticsConfig();
  const requestId = crypto.randomUUID();
  const events: ServerEvent[] = [];
  const log = (line: string) => console.log(line);
  // Spec 10.5: registered first, so it runs on every path once the response is sent.
  after(() => deliverEvents(events, { ...analytics, requestId, log }));

  return handleSummarize(request, {
    backend: backend(),
    safeFetch,
    extractArticle,
    now: () => performance.now(),
    sleep: (ms, signal) => wait(ms, undefined, { signal }),
    log,
    newRequestId: () => requestId,
    record: (event) => events.push(event),
    environment: analytics.environment,
  });
}

export const POST = handle;
// Every other method is refused at the door with the route's own JSON, not the framework's page.
export const GET = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
