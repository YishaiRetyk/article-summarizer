import { expect, test } from 'vitest';
import type { BrowserClient } from '../supabase/browser';
import { supabaseSource } from './source';

// A fake Supabase client that records the calls a query makes.
function recordingClient(result: { data: unknown[] | null; error: { message: string } | null }) {
  const calls: [string, ...unknown[]][] = [];
  const query = {
    select: (...a: unknown[]) => (calls.push(['select', ...a]), query),
    order: (...a: unknown[]) => (calls.push(['order', ...a]), query),
    limit: (...a: unknown[]) => (calls.push(['limit', ...a]), query),
    or: (...a: unknown[]) => (calls.push(['or', ...a]), query),
    then: (done: (r: typeof result) => unknown) => Promise.resolve(result).then(done),
  };
  const listeners: { filter: unknown; cb: (p: { new: unknown }) => void }[] = [];
  const channel = {
    on: (_kind: string, filter: unknown, cb: (p: { new: unknown }) => void) => {
      listeners.push({ filter, cb });
      return channel;
    },
    subscribe: (cb: (s: string) => void) => (cb('SUBSCRIBED'), channel),
  };
  const client = {
    from: (table: string) => (calls.push(['from', table]), query),
    channel: (name: string, opts: unknown) => (calls.push(['channel', name, opts]), channel),
    removeChannel: () => (calls.push(['removeChannel']), Promise.resolve('ok')),
  };
  return { client: client as unknown as BrowserClient, calls, listeners };
}

test('the first page: explicit columns without steer_key, newest first, 100 rows', async () => {
  const { client, calls } = recordingClient({ data: [{ id: 'x' }], error: null });
  expect(await supabaseSource(client).readPage()).toEqual([{ id: 'x' }]);
  expect(calls).toEqual([
    ['from', 'summaries'],
    ['select', 'id, url, steer, title, language, takeaway, key_points, truncated, created_at'],
    ['order', 'created_at', { ascending: false }],
    ['order', 'id', { ascending: false }],
    ['limit', 100],
  ]);
});

test('an older page goes below the (created_at, id) cursor', async () => {
  const { client, calls } = recordingClient({ data: [], error: null });
  await supabaseSource(client).readPage({
    created_at: '2026-12-12T17:02:36.777384+00:00',
    id: '0e1f6586-d015-4359-a084-3f91394022c1',
  });
  expect(calls.at(-1)).toEqual([
    'or',
    'created_at.lt."2026-12-12T17:02:36.777384+00:00",and(created_at.eq."2026-12-12T17:02:36.777384+00:00",id.lt."0e1f6586-d015-4359-a084-3f91394022c1")',
  ]);
});

test('a refused read throws', async () => {
  const { client } = recordingClient({ data: null, error: { message: 'down' } });
  await expect(supabaseSource(client).readPage()).rejects.toThrow('down');
});

test('it listens for INSERT on public.summaries and hands on the new row', () => {
  const { client, calls, listeners } = recordingClient({ data: [], error: null });
  const got: unknown[] = [];
  const statuses: string[] = [];
  const stop = supabaseSource(client).listen(
    (raw) => got.push(raw),
    (s) => statuses.push(s),
  );
  expect(listeners[0].filter).toEqual({ event: 'INSERT', schema: 'public', table: 'summaries' });
  listeners[0].cb({ new: { id: 'y' } });
  expect(got).toEqual([{ id: 'y' }]);
  expect(statuses).toEqual(['SUBSCRIBED']);
  stop();
  expect(calls.at(-1)).toEqual(['removeChannel']);
});
