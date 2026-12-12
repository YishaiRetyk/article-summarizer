import { createFakeProvider, type FakeStep } from '../../llm/fake';
import type { ServerEvent } from '../../analytics/deliver';
import { createFakeStore } from '../../summarize/testing/fake-store';
import { APP, ARTICLE_TEXT, IP_SECRET } from '../../summarize/testing/harness';
import { handleFollowUp, type FollowUpDeps } from '../handler';

export const ANSWERED = {
  language: 'en',
  answered: true,
  answer: 'The harbour authority approved it on Tuesday.',
};
export const NOT_ANSWERED = { language: 'en', answered: false, answer: '' };

/** The article's URL, and the row's id once `seed` has saved it. */
export const ARTICLE_URL = 'https://news.example.com/world/sea-wall';

type HarnessOptions = {
  steps?: FakeStep[];
  cap?: number;
  share?: number;
  backend?: false;
  /** Shares a database with another harness (the summary route's), as both routes do. */
  db?: ReturnType<typeof createFakeStore>;
  now?: () => number;
};

/**
 * The follow-up route with every dependency faked: the store behaves like the SQL, the provider
 * plays a script, the clock moves only when the route sleeps.
 */
export function createFollowUpHarness(options: HarnessOptions = {}) {
  let clock = Date.parse('2026-12-12T17:40:00Z');
  const now = options.now ?? (() => clock);
  const db = options.db ?? createFakeStore({ now });
  const provider = createFakeProvider(options.steps ?? [{ output: ANSWERED }]);
  const sleeps: number[] = [];
  const logs: string[] = [];
  /** Every event the route recorded, in order, as `after()` would deliver them. */
  const events: ServerEvent[] = [];
  let ids = 0;

  const deps: FollowUpDeps = {
    backend:
      options.backend === false
        ? null
        : {
            store: db.store,
            provider,
            dailyRequestCap: options.cap ?? 20,
            followUpDailyShare: options.share ?? 8,
            ipHashSecret: IP_SECRET,
          },
    now,
    async sleep(ms) {
      sleeps.push(ms);
      clock += ms;
    },
    log: (line) => logs.push(line),
    newRequestId: () => `00000000-0000-4000-b000-${String(++ids).padStart(12, '0')}`,
    record: (event) => events.push(event),
    environment: 'preview',
    wallClock: now,
  };

  /** Saves a summary and its text, as the summary route would. Returns the row's id. */
  async function seed(
    url = ARTICLE_URL,
    text: { text?: string; truncated?: boolean; title?: string } = {},
  ) {
    const saved = await db.store.saveSummary(
      {
        url,
        steer: '',
        steerKey: '',
        title: text.title ?? 'Sea wall approved',
        language: 'en',
        takeaway: 'The sea wall goes ahead.',
        keyPoints: ['One.', 'Two.', 'Three.'],
        truncated: text.truncated ?? false,
        text: text.text ?? ARTICLE_TEXT,
      },
      new AbortController().signal,
    );
    if (!('row' in saved)) throw new Error('seed did not save');
    db.calls.length = 0;
    return saved.row.id;
  }

  async function ask(
    body: unknown,
    init: { headers?: Record<string, string>; method?: string; raw?: string } = {},
  ) {
    const headers = {
      'content-type': 'application/json',
      'x-vercel-forwarded-for': '203.0.113.7',
      ...init.headers,
    };
    const method = init.method ?? 'POST';
    const request = new Request(`${APP}/api/follow-up`, {
      method,
      headers,
      body: method === 'GET' ? undefined : (init.raw ?? JSON.stringify(body)),
    });
    const response = await handleFollowUp(request, deps);
    const json = await response.json();
    return { response, json, status: response.status };
  }

  /** Moves the clock, as time spent inside an attempt would. */
  const advance = (ms: number) => {
    clock += ms;
  };

  return { deps, db, provider, sleeps, logs, events, seed, ask, advance };
}
