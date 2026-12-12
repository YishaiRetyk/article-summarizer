import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { StoreError } from '../summarize/store';
import { createSupabaseStore } from './supabase';

const ROW = {
  id: '00000000-0000-4000-8000-000000000001',
  url: 'https://news.example.com/a',
  steer: 'For a beginner',
  steer_key: 'for a beginner',
  title: 'T',
  language: 'en',
  takeaway: 'A.',
  key_points: ['a', 'b', 'c'],
  truncated: false,
  created_at: '2026-12-12T17:02:36.777384+00:00',
  created: true,
};

/** The store over a fake PostgREST that answers every call with `body` and `status`. */
function storeAnswering(body: unknown, status = 200) {
  const calls: { path: string; body: unknown }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  const store = createSupabaseStore({
    url: 'https://db.example.supabase.co',
    secretKey: 'test-secret',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  return { store, calls };
}

const input = (steerKey: string) => ({
  url: ROW.url,
  steer: steerKey ? ROW.steer : '',
  steerKey,
  title: 'T',
  language: 'en',
  takeaway: 'A.',
  keyPoints: ['a', 'b', 'c'],
  truncated: false,
  text: 'x'.repeat(500),
});
const signal = () => AbortSignal.timeout(1_000);

describe('Criterion 6: the real store reads the save of migration 0003', () => {
  test('a steered save that returns no row is the steer limit', async () => {
    const { store, calls } = storeAnswering([]);
    expect(await store.saveSummary(input('for a beginner'), signal())).toEqual({
      steerLimitReached: true,
    });
    expect(calls[0].path).toBe('/rest/v1/rpc/save_summary');
    expect(calls[0].body).toMatchObject({ p_steer_key: 'for a beginner' });
  });

  test('an unsteered save that returns no row is the database failing, never the limit', async () => {
    const { store } = storeAnswering([]);
    await expect(store.saveSummary(input(''), signal())).rejects.toEqual(
      new StoreError('unavailable'),
    );
  });

  test('a returned row is the row as the list read returns it, without steer_key', async () => {
    const { store } = storeAnswering([ROW]);
    const result = await store.saveSummary(input('for a beginner'), signal());
    expect(result).toEqual({
      row: {
        id: ROW.id,
        url: ROW.url,
        steer: ROW.steer,
        title: 'T',
        language: 'en',
        takeaway: 'A.',
        key_points: ['a', 'b', 'c'],
        truncated: false,
        created_at: ROW.created_at,
      },
      created: true,
    });
  });

  test('a refused row is `rejected`; an outage is `unavailable`', async () => {
    const refused = storeAnswering({ code: '23514', message: 'check' }, 400);
    await expect(refused.store.saveSummary(input('k'), signal())).rejects.toEqual(
      new StoreError('rejected'),
    );
    const down = storeAnswering({ code: '57P01', message: 'down' }, 503);
    await expect(down.store.saveSummary(input('k'), signal())).rejects.toEqual(
      new StoreError('unavailable'),
    );
  });

  test('count_steered_rows: the number, or `unavailable` for anything else', async () => {
    const { store, calls } = storeAnswering(4);
    expect(await store.countSteeredRows(ROW.url, signal())).toBe(4);
    expect(calls[0]).toEqual({ path: '/rest/v1/rpc/count_steered_rows', body: { p_url: ROW.url } });
    await expect(storeAnswering(null).store.countSteeredRows(ROW.url, signal())).rejects.toEqual(
      new StoreError('unavailable'),
    );
  });
});
