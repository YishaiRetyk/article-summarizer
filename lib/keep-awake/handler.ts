import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * The keep-awake route (spec 9.9). Vercel's daily cron calls it with `Authorization: Bearer
 * <CRON_SECRET>`; with that header it makes one read through the Data API, and without it it
 * answers 401 and reads nothing. An unset or blank `CRON_SECRET` fails closed: every request is
 * refused. A failed read is not retried.
 */
export type KeepAwakeDeps = {
  /** `CRON_SECRET` as the deployment holds it. */
  cronSecret: string | undefined;
  /** The one read. It throws when the database did not answer. */
  read: () => Promise<void>;
};

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Compared as digests, so the time taken says nothing about the secret or its length. */
function sameSecret(sent: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(sent), digest(expected));
}

export async function handleKeepAwake(request: Request, deps: KeepAwakeDeps): Promise<Response> {
  const secret = deps.cronSecret?.trim();
  const sent = request.headers.get('authorization');
  if (!secret || sent === null || !sameSecret(sent, `Bearer ${secret}`)) {
    return json(401, { error: 'unauthorized' });
  }
  try {
    await deps.read();
  } catch {
    return json(503, { error: 'database_unavailable' });
  }
  return json(200, { ok: true });
}
