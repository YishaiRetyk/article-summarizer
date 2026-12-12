import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  browserAnalytics,
  BROWSER_CONFIG,
  resetBrowserAnalytics,
  startBrowserAnalytics,
  type BrowserClient,
} from './browser';

/** A stand-in for posthog-js that records what the page asked of it. */
function fakePostHog() {
  const calls: { method: string; args: unknown[] }[] = [];
  const client: BrowserClient = {
    init: (...args) => {
      calls.push({ method: 'init', args });
      return client as never;
    },
    register: (...args) => void calls.push({ method: 'register', args }),
    capture: (...args) => {
      calls.push({ method: 'capture', args });
      return undefined;
    },
    get_distinct_id: () => '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d',
    get_session_id: () => '019b1f2e-4444-7a5b-8c6d-7e8f9a0b1c2d',
  };
  const load = vi.fn(async () => ({ default: client }));
  return { calls, load, captured: () => calls.filter((c) => c.method === 'capture') };
}

const START = {
  allowed: true,
  token: 'phc_test',
  host: 'https://eu.i.posthog.com',
  environment: 'preview' as const,
  isProof: false,
};

beforeEach(() => resetBrowserAnalytics());

describe('Criterion 2: for a refused region the page loads no analytics script and sends nothing', () => {
  test('the script is never loaded, and no event leaves the page', async () => {
    const ph = fakePostHog();
    await startBrowserAnalytics({ ...START, allowed: false, load: ph.load });
    browserAnalytics.capture('summary_submitted', { has_steer: true });
    browserAnalytics.capture('followup_submitted', {});
    expect(ph.load).not.toHaveBeenCalled();
    expect(ph.calls).toEqual([]);
    // The POST bodies carry no browser id, so the server's events use server:<request_id>.
    expect(browserAnalytics.ids()).toEqual({});
  });

  test('a proof run is still marked on the POST bodies, for the server events', async () => {
    const ph = fakePostHog();
    await startBrowserAnalytics({ ...START, allowed: false, isProof: true, load: ph.load });
    expect(browserAnalytics.ids()).toEqual({ isProof: true });
    expect(ph.load).not.toHaveBeenCalled();
  });
});

describe('The browser analytics, as spec 10.5', () => {
  test('with no token set nothing is loaded or sent', async () => {
    const ph = fakePostHog();
    await startBrowserAnalytics({ ...START, token: undefined, load: ph.load });
    browserAnalytics.capture('summary_submitted', { has_steer: false });
    expect(ph.load).not.toHaveBeenCalled();
  });

  test('a local run sends nothing unless opted in', async () => {
    const ph = fakePostHog();
    await startBrowserAnalytics({ ...START, environment: 'development', load: ph.load });
    expect(ph.load).not.toHaveBeenCalled();
    await startBrowserAnalytics({
      ...START,
      environment: 'development',
      developmentOptIn: true,
      load: ph.load,
    });
    expect(ph.load).toHaveBeenCalledTimes(1);
  });

  test('init on the EU host, memory persistence, everything but pageviews off', async () => {
    const ph = fakePostHog();
    await startBrowserAnalytics({ ...START, load: ph.load });
    const [token, config] = ph.calls[0].args as [string, Record<string, unknown>];
    expect(ph.calls[0].method).toBe('init');
    expect(token).toBe('phc_test');
    expect(config).toMatchObject({
      api_host: 'https://eu.i.posthog.com',
      persistence: 'memory',
      person_profiles: 'identified_only',
      autocapture: false,
      disable_session_recording: true,
      enable_recording_console_log: false,
      capture_heatmaps: false,
      capture_performance: false,
      capture_exceptions: false,
      capture_dead_clicks: false,
    });
    expect(config).toMatchObject(BROWSER_CONFIG);
  });

  test('a proof run turns off the bot filter, so an automated browser is counted; a visit keeps it', async () => {
    const visit = fakePostHog();
    await startBrowserAnalytics({ ...START, load: visit.load });
    expect((visit.calls[0].args[1] as Record<string, unknown>).opt_out_useragent_filter).toBe(
      false,
    );
    resetBrowserAnalytics();
    const proof = fakePostHog();
    await startBrowserAnalytics({ ...START, isProof: true, load: proof.load });
    expect((proof.calls[0].args[1] as Record<string, unknown>).opt_out_useragent_filter).toBe(true);
  });

  test('$pageview is sent once, with environment and is_proof, and identify is never called', async () => {
    const ph = fakePostHog();
    await startBrowserAnalytics({ ...START, isProof: true, load: ph.load });
    expect(ph.calls.map((c) => c.method)).toEqual(['init', 'register', 'capture']);
    expect(ph.calls[1].args[0]).toEqual({ environment: 'preview', is_proof: true });
    expect(ph.captured().map((c) => c.args[0])).toEqual(['$pageview']);
  });

  test('summary_submitted carries has_steer and nothing about the URL', async () => {
    const ph = fakePostHog();
    await startBrowserAnalytics({ ...START, load: ph.load });
    browserAnalytics.capture('summary_submitted', {
      has_steer: true,
      url: 'https://news.example.com/private',
    } as never);
    const [, event] = ph.captured();
    expect(event.args).toEqual([
      'summary_submitted',
      { environment: 'preview', is_proof: false, has_steer: true },
    ]);
  });

  test("the POST bodies get the browser's ids, and the proof label when the run is a proof", async () => {
    const ph = fakePostHog();
    await startBrowserAnalytics({ ...START, isProof: true, load: ph.load });
    expect(browserAnalytics.ids()).toEqual({
      distinctId: '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d',
      sessionId: '019b1f2e-4444-7a5b-8c6d-7e8f9a0b1c2d',
      isProof: true,
    });
  });

  test('before the script has loaded, a submit sends no event and no ids, and proceeds', () => {
    expect(() => browserAnalytics.capture('summary_submitted', { has_steer: false })).not.toThrow();
    expect(browserAnalytics.ids()).toEqual({});
  });

  test('a failure to load the script changes nothing on the page', async () => {
    await expect(
      startBrowserAnalytics({
        ...START,
        load: async () => {
          throw new Error('blocked');
        },
      }),
    ).resolves.toBeUndefined();
    expect(browserAnalytics.ids()).toEqual({});
  });
});

describe('Criterion 2: posthog-js is only ever imported on demand', () => {
  test('no source file imports it statically; instrumentation-client.ts imports it with import()', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const root = join(__dirname, '..', '..');
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        if (name === 'node_modules' || name.startsWith('.')) return [];
        const path = join(dir, name);
        return statSync(path).isDirectory()
          ? walk(path)
          : /\.(ts|tsx|mjs|js)$/.test(name)
            ? [path]
            : [];
      });
    const sources = ['app', 'components', 'lib']
      .flatMap((d) => walk(join(root, d)))
      .concat(join(root, 'instrumentation-client.ts'))
      .filter((p) => !/\.test\.tsx?$/.test(p));
    const staticImports = sources.filter((p) =>
      /(from\s+|import\s+)['"]posthog-js/.test(readFileSync(p, 'utf8')),
    );
    expect(staticImports.map((p) => relative(root, p))).toEqual([]);
    expect(readFileSync(join(root, 'instrumentation-client.ts'), 'utf8')).toMatch(
      /import\(\s*'posthog-js\/dist\/module\.no-external'\s*\)/,
    );
  });
});
