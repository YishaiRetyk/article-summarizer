import type { Extraction } from '../../extract/extract';
import type { HtmlMediaType, SafeFetchOptions, SafeFetchResult } from '../../fetch/safe-fetch';
import { createFakeProvider, type FakeStep } from '../../llm/fake';
import type { ServerEvent } from '../../analytics/deliver';
import { handleSummarize, type SummarizeDeps } from '../handler';
import { createFakeStore } from './fake-store';

export const APP = 'https://summaries.example';
export const IP_SECRET = 'test-ip-hash-secret';

/** An English article over the 500-character floor. */
export const ARTICLE_TEXT =
  'The harbour authority approved a new sea wall on Tuesday after three years of debate. ' +
  'Engineers say the wall will protect the old town from winter storms. '.repeat(8);

export const VALID_OUTPUT = {
  language: 'en',
  steer_applied: false,
  takeaway: 'The sea wall goes ahead after three years of argument.',
  key_points: [
    'Engineers expect it to protect the old town.',
    'Winter storms drove the decision.',
    'The vote came on Tuesday.',
  ],
};

type HarnessOptions = {
  steps?: FakeStep[];
  cap?: number;
  fetchResult?: SafeFetchResult;
  extraction?: Extraction | (() => Extraction);
  mediaType?: HtmlMediaType;
  backend?: false;
};

/**
 * The route with every dependency faked: the store behaves like the SQL, the provider plays a
 * script, the clock moves only when the route sleeps.
 */
export function createHarness(options: HarnessOptions = {}) {
  let clock = Date.parse('2026-12-12T17:40:00Z');
  const now = () => clock;
  const db = createFakeStore({ now });
  const provider = createFakeProvider(options.steps ?? [{ output: VALID_OUTPUT }]);
  const fetches: { url: string; options: SafeFetchOptions }[] = [];
  const extractions: { html: string; url: string; mediaType: HtmlMediaType }[] = [];
  const sleeps: number[] = [];
  const logs: string[] = [];
  /** Every event the route recorded, in order, as `after()` would deliver them. */
  const events: ServerEvent[] = [];
  let ids = 0;

  const deps: SummarizeDeps = {
    backend:
      options.backend === false
        ? null
        : {
            store: db.store,
            provider,
            dailyRequestCap: options.cap ?? 20,
            ipHashSecret: IP_SECRET,
          },
    async safeFetch(url, fetchOptions) {
      fetches.push({ url, options: fetchOptions });
      return (
        options.fetchResult ?? {
          ok: true,
          html: `<html><body><article>${ARTICLE_TEXT}</article></body></html>`,
          upstreamStatus: 200,
          mediaType: options.mediaType ?? 'text/html',
        }
      );
    },
    extractArticle(html, url, mediaType) {
      extractions.push({ html, url, mediaType });
      const given = options.extraction;
      if (typeof given === 'function') return given();
      return (
        given ?? {
          ok: true,
          title: 'Sea wall approved',
          text: ARTICLE_TEXT,
          truncated: false,
          chars: ARTICLE_TEXT.length,
        }
      );
    },
    now,
    async sleep(ms) {
      sleeps.push(ms);
      clock += ms;
    },
    log: (line) => logs.push(line),
    newRequestId: () => `00000000-0000-4000-a000-${String(++ids).padStart(12, '0')}`,
    record: (event) => events.push(event),
    environment: 'preview',
    wallClock: now,
  };

  async function submit(
    body: unknown,
    init: { headers?: Record<string, string>; method?: string; raw?: string } = {},
  ) {
    const headers = {
      'content-type': 'application/json',
      'x-vercel-forwarded-for': '203.0.113.7',
      ...init.headers,
    };
    const method = init.method ?? 'POST';
    const request = new Request(`${APP}/api/summarize`, {
      method,
      headers,
      body: method === 'GET' ? undefined : (init.raw ?? JSON.stringify(body)),
    });
    const response = await handleSummarize(request, deps);
    const json = await response.json();
    return { response, json, status: response.status };
  }

  /** Moves the clock, as time spent inside an attempt would. */
  const advance = (ms: number) => {
    clock += ms;
  };

  return { deps, db, provider, fetches, extractions, sleeps, logs, events, submit, advance };
}
