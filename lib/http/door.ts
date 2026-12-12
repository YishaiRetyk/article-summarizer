import 'server-only';

import { MAX_BODY_BYTES } from '../llm/limits';

/**
 * The door both routes stand behind (spec 6.2 step 1, 7): method, content type, body size and
 * origin, then a JSON object. What the object must hold is each route's own check.
 */
export type DoorResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; code: 'invalid_request' | 'forbidden_origin' }
  /** The door's deadline passed before the body ended; the stream was cancelled. */
  | { ok: false; code: 'deadline' };

/**
 * `signal` is the route's early deadline (spec 6.10: door, lookup and limits): when it fires
 * before the body has ended, reading stops and the body stream is cancelled.
 */
export async function passDoor(request: Request, signal: AbortSignal): Promise<DoorResult> {
  const refuse = (code: 'invalid_request' | 'forbidden_origin') => ({ ok: false, code }) as const;
  if (request.method !== 'POST') return refuse('invalid_request');

  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return refuse('invalid_request');

  const length = request.headers.get('content-length');
  if (length !== null && !(Number(length) <= MAX_BODY_BYTES)) return refuse('invalid_request');

  // An absent Origin is allowed; one that names another host is refused.
  const origin = request.headers.get('origin');
  const ownHost = new URL(request.url).host;
  if (origin !== null && (!URL.canParse(origin) || new URL(origin).host !== ownHost)) {
    return refuse('forbidden_origin');
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site') return refuse('forbidden_origin');

  const raw = await readCapped(request, signal);
  if (raw === DEADLINE) return { ok: false, code: 'deadline' };
  if (raw === null) return refuse('invalid_request');
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return refuse('invalid_request');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refuse('invalid_request');
  }
  return { ok: true, body: body as Record<string, unknown> };
}

const DEADLINE = Symbol('deadline');

/**
 * The body as UTF-8 text, or null past 4 KB whatever `Content-Length` said, or not UTF-8.
 * `DEADLINE` when the signal fires first: the stream is cancelled, and a read left pending ends
 * with it. A route handler's `request.body` is the standard `ReadableStream`, so its reader's
 * `cancel()` is how it is cancelled.
 */
async function readCapped(
  request: Request,
  signal: AbortSignal,
): Promise<string | null | typeof DEADLINE> {
  if (request.body === null) return null;
  const reader = request.body.getReader();
  const expired = new Promise<typeof DEADLINE>((resolve) => {
    if (signal.aborted) resolve(DEADLINE);
    else signal.addEventListener('abort', () => resolve(DEADLINE), { once: true });
  });
  const chunks: Uint8Array[] = [];
  let size = 0;
  const giveUp = (): typeof DEADLINE => {
    // Not awaited: a source whose cancel never settles must not hold the answer.
    reader.cancel().catch(() => {});
    return DEADLINE;
  };
  for (;;) {
    // Checked on every turn: a stream whose reads are always ready would otherwise win every race.
    if (signal.aborted) return giveUp();
    const next = await Promise.race([reader.read(), expired]);
    if (next === DEADLINE) return giveUp();
    const { done, value } = next;
    if (done) break;
    // Let the timers run, so the deadline can fire even when every read is ready at once.
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (value.byteLength === 0) continue;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    return null;
  }
}
