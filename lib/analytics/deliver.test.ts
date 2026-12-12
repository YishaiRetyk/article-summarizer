import { gunzipSync, inflateSync } from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { buildEvent } from './events';
import { deliverEvents, SHUTDOWN_MS, type Delivery, type ServerEvent } from './deliver';

type Transport = NonNullable<Delivery['fetch']>;

const REQUEST = '00000000-0000-4000-a000-000000000001';
const AT = Date.parse('2026-12-12T17:40:00Z');

function anEvent(at = AT): ServerEvent {
  return {
    ...buildEvent('summary_request_failure', {
      environment: 'preview',
      is_proof: true,
      request_id: REQUEST,
      has_browser_id: false,
      outcome_code: 'region_unavailable',
      http_status: 451,
    } as never),
    distinctId: `server:${REQUEST}`,
    at,
  };
}

/** The JSON a capture request carried, whatever its compression. */
async function bodyOf(init: { body?: unknown; headers?: Record<string, string> }) {
  const raw = init.body;
  const bytes =
    typeof raw === 'string'
      ? Buffer.from(raw)
      : raw instanceof Uint8Array
        ? Buffer.from(raw)
        : raw instanceof Blob
          ? Buffer.from(await raw.arrayBuffer())
          : Buffer.from(String(raw));
  const encoding = Object.entries(init.headers ?? {}).find(
    ([k]) => k.toLowerCase() === 'content-encoding',
  )?.[1];
  const text =
    encoding === 'gzip'
      ? gunzipSync(bytes).toString()
      : encoding === 'deflate'
        ? inflateSync(bytes).toString()
        : bytes.toString();
  return JSON.parse(text);
}

/** A transport that records every request and answers 200. */
function recorder() {
  const requests: { url: string; json: unknown }[] = [];
  const fetch = vi.fn(async (url: string, init: Parameters<Transport>[1]) => {
    requests.push({ url, json: await bodyOf(init as never) });
    return {
      status: 200,
      text: async () => '{}',
      json: async () => ({}),
      headers: new Headers(),
    } as never;
  });
  return { requests, fetch: fetch as typeof fetch & Transport };
}

describe('Server delivery, as spec 10.5', () => {
  test('with no token set nothing is sent and no client is made', async () => {
    const { requests, fetch } = recorder();
    const logs: string[] = [];
    for (const token of [undefined, '', '   ']) {
      await deliverEvents([anEvent()], {
        token,
        host: 'https://eu.i.posthog.com',
        requestId: REQUEST,
        log: (l) => logs.push(l),
        fetch,
      });
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
    expect(logs).toEqual([]);
  });

  test('each event goes to the EU host, personless, with the time it happened', async () => {
    const { requests, fetch } = recorder();
    await deliverEvents([anEvent(AT), anEvent(AT + 1_500)], {
      token: 'phc_test',
      host: 'https://eu.i.posthog.com',
      requestId: REQUEST,
      log: () => {},
      fetch,
    });
    expect(requests.length).toBeGreaterThan(0);
    for (const { url } of requests) expect(new URL(url).host).toBe('eu.i.posthog.com');
    const sent = requests.flatMap(({ json }) => {
      const body = json as { batch?: unknown[]; events?: unknown[] };
      return (body.batch ?? body.events ?? [body]) as Record<string, unknown>[];
    });
    expect(sent).toHaveLength(2);
    for (const [i, event] of sent.entries()) {
      expect(event.event).toBe('summary_request_failure');
      expect(event.distinct_id).toBe(`server:${REQUEST}`);
      expect(new Date(event.timestamp as string).getTime()).toBe(AT + i * 1_500);
      const options = (event.options ?? {}) as Record<string, unknown>;
      const properties = event.properties as Record<string, unknown>;
      expect(options.process_person_profile ?? properties.$process_person_profile).toBe(false);
      expect(properties).toMatchObject({
        environment: 'preview',
        is_proof: true,
        request_id: REQUEST,
        outcome_code: 'region_unavailable',
        http_status: 451,
      });
    }
  });

  test('PostHog unreachable: delivery ends within the shutdown bound and writes one log line', async () => {
    const fetch = vi.fn(() => new Promise<never>(() => {}));
    const logs: string[] = [];
    const started = performance.now();
    await deliverEvents([anEvent(), anEvent()], {
      token: 'phc_test',
      host: 'https://eu.i.posthog.com',
      requestId: REQUEST,
      log: (l) => logs.push(l),
      fetch,
      shutdownMs: 300,
    });
    const took = performance.now() - started;
    expect(took).toBeLessThan(300 + 400);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0])).toEqual({
      request_id: REQUEST,
      posthog_delivery: 'failed',
      events: 2,
    });
  });

  test('PostHog refusing the connection: within the bound, one log line, never a throw', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const logs: string[] = [];
    const started = performance.now();
    await expect(
      deliverEvents([anEvent()], {
        token: 'phc_test',
        host: 'https://eu.i.posthog.com',
        requestId: REQUEST,
        log: (l) => logs.push(l),
        fetch,
        shutdownMs: 300,
      }),
    ).resolves.toBeUndefined();
    expect(performance.now() - started).toBeLessThan(300 + 400);
    // Retries are off (captureMaxRetries 0); posthog-node 6.9 still sends a failed batch once more
    // when it shuts down, inside the same bound.
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(2);
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toContain('fetch failed');
  });

  test('the bound is 3 s, as the spec says', () => {
    expect(SHUTDOWN_MS).toBe(3_000);
  });
});
