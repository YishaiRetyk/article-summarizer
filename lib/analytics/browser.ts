/**
 * The browser analytics of spec 10.5, started by `instrumentation-client.ts`. posthog-js is loaded
 * on demand, so for a refused region (spec 6.9), with no token, or in a local run that has not
 * opted in, the script is never fetched and nothing leaves the page. When it does load: the EU
 * host, memory persistence (no cookie, no local storage: every page load is a new visitor), and
 * everything but pageviews off, in the init as in the project's settings. Before the script has
 * loaded a submit sends no event and no ids, and proceeds (spec 10.3).
 */
import { buildEvent, type Environment, type EventInput } from './events';

/** What the page uses of posthog-js. */
export type BrowserClient = {
  init(token: string, config: Record<string, unknown>): unknown;
  register(properties: Record<string, unknown>): void;
  capture(event: string, properties?: Record<string, unknown>): unknown;
  get_distinct_id(): string;
  get_session_id(): string;
};

/**
 * The init, apart from the host. Pageviews are captured by hand after `register`, so the first
 * one carries `environment` and `is_proof` too. Nothing here calls `identify`.
 */
export const BROWSER_CONFIG = {
  persistence: 'memory',
  person_profiles: 'identified_only',
  capture_pageview: false,
  capture_pageleave: false,
  autocapture: false,
  rageclick: false,
  capture_dead_clicks: false,
  capture_heatmaps: false,
  capture_performance: false,
  capture_exceptions: false,
  disable_session_recording: true,
  enable_recording_console_log: false,
  disable_surveys: true,
  disable_product_tours: true,
  disable_conversations: true,
  disable_web_experiments: true,
  disable_external_dependency_loading: true,
  // No /flags request and no remote config: nothing in the project's settings can turn on what
  // this init turns off.
  advanced_disable_flags: true,
  save_campaign_params: false,
} as const;

export type BrowserStart = {
  /** False for a refused region: the server render says so (spec 18 item 10). */
  allowed: boolean;
  token: string | undefined;
  host: string | undefined;
  environment: Environment;
  /** The page was opened with `?proof=1` (spec 18 item 9). */
  isProof: boolean;
  /** A local run sends nothing unless this is set. */
  developmentOptIn?: boolean;
  load: () => Promise<{ default: BrowserClient }>;
};

const EU_HOST = 'https://eu.i.posthog.com';

let client: BrowserClient | null = null;
let common: { environment: Environment; is_proof: boolean } | null = null;
let proof = false;

/** Starts the analytics. Never throws: a blocked or failed script changes nothing on the page. */
export async function startBrowserAnalytics(start: BrowserStart): Promise<void> {
  proof = start.isProof;
  const token = start.token?.trim();
  if (!start.allowed || !token) return;
  if (start.environment === 'development' && !start.developmentOptIn) return;
  try {
    const { default: posthog } = await start.load();
    posthog.init(token, {
      ...BROWSER_CONFIG,
      api_host: start.host?.trim() || EU_HOST,
      // posthog-js drops events from a browser that says it is automated (navigator.webdriver),
      // and the proof run is one (spec 13.6). Its events are marked is_proof, which both insights
      // leave out; an ordinary visit keeps the filter.
      opt_out_useragent_filter: start.isProof,
    });
    common = { environment: start.environment, is_proof: start.isProof };
    posthog.register(common);
    posthog.capture('$pageview');
    client = posthog;
  } catch {
    client = null;
  }
}

type BrowserEventName = 'summary_submitted' | 'followup_submitted';
type OwnProperties<N extends BrowserEventName> = Omit<EventInput<N>, 'environment' | 'is_proof'>;

export const browserAnalytics = {
  /** A browser event, built by the schema's one builder. Nothing when the script is not running. */
  capture<N extends BrowserEventName>(name: N, properties: OwnProperties<N>): void {
    if (!client || !common) return;
    try {
      const event = buildEvent(name, { ...properties, ...common } as EventInput<N>);
      client.capture(event.event, event.properties);
    } catch {
      // Analytics never breaks the page.
    }
  },

  /** What the POST bodies carry for spec 10.3, and the proof run's label. */
  ids(): { distinctId?: string; sessionId?: string; isProof?: true } {
    const ids: { distinctId?: string; sessionId?: string; isProof?: true } = {};
    if (client) {
      try {
        ids.distinctId = client.get_distinct_id();
        ids.sessionId = client.get_session_id();
      } catch {
        // The server uses server:<request_id>.
      }
    }
    if (proof) ids.isProof = true;
    return ids;
  },
};

export type BrowserAnalytics = typeof browserAnalytics;

/** For a test. */
export function resetBrowserAnalytics(): void {
  client = null;
  common = null;
  proof = false;
}
