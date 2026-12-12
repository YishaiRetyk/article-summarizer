import 'server-only';

import { PostHog, type PostHogOptions } from 'posthog-node';
import type { BuiltEvent } from './events';

/**
 * Server delivery, as spec 10.5. The route registers this in `after()` at the top of its handler,
 * so it runs on every path once the response is sent. One request-scoped `posthog-node` client on
 * the EU host sends each event at once, with a short request timeout and no retries; an error
 * listener writes one log line; `shutdown(3000)` bounds the wait. PostHog being slow or down never
 * changes or delays a response: those events are dropped and the log line is their only record.
 * With no token set (local runs, CI) nothing is made and nothing is sent.
 */

/** An event built by the schema's one builder, with whom it is about and when it happened. */
export type ServerEvent = BuiltEvent & { distinctId: string; at: number };

export const SHUTDOWN_MS = 3_000;
/** Below the shutdown bound, so a request that hangs is given up before the bound runs out. */
const REQUEST_TIMEOUT_MS = 2_500;
const EU_HOST = 'https://eu.i.posthog.com';

export type Delivery = {
  token: string | undefined;
  host: string | undefined;
  requestId: string;
  log: (line: string) => void;
  /** The transport, for a test; the global `fetch` otherwise. */
  fetch?: PostHogOptions['fetch'];
  /** For a test; `SHUTDOWN_MS` otherwise. */
  shutdownMs?: number;
};

export async function deliverEvents(events: ServerEvent[], delivery: Delivery): Promise<void> {
  const token = delivery.token?.trim();
  if (!token || events.length === 0) return;

  let reported = false;
  // One line, whatever went wrong and however often: the error itself is never written, since a
  // message can carry anything.
  const report = () => {
    if (reported) return;
    reported = true;
    delivery.log(
      JSON.stringify({
        request_id: delivery.requestId,
        posthog_delivery: 'failed',
        events: events.length,
      }),
    );
  };

  try {
    const client = new PostHog(token, {
      host: delivery.host?.trim() || EU_HOST,
      flushAt: 1,
      flushInterval: 0,
      requestTimeout: REQUEST_TIMEOUT_MS,
      captureMaxRetries: 0,
      fetchRetryCount: 0,
      // Exception capture stays off on the server: messages and stacks can embed URLs or text.
      enableExceptionAutocapture: false,
      disableGeoip: true,
      ...(delivery.fetch ? { fetch: delivery.fetch } : {}),
    });
    client.on('error', report);
    for (const event of events) {
      client.capture({
        distinctId: event.distinctId,
        event: event.event,
        properties: event.properties,
        timestamp: new Date(event.at),
        options: { process_person_profile: false },
      });
    }
    const bound = delivery.shutdownMs ?? SHUTDOWN_MS;
    // `shutdown` resolves at its bound; the race is a second guard that never lets it run past.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), bound + 100);
    });
    const ended = await Promise.race([client.shutdown(bound).then(() => 'done' as const), late]);
    clearTimeout(timer);
    if (ended === 'late') report();
  } catch {
    report();
  }
}
