// What the publishable key can do (spec 9.5): read summaries, and nothing else. Every refusal is
// asserted by its error, and the row that the refused update and delete aimed at is read back
// unchanged.
import { createClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, test } from 'vitest';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key) {
  throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.');
}
if (!key.startsWith('sb_publishable_'))
  throw new Error('This test runs with the publishable key only.');

const client = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const COLUMNS = 'id, url, steer, title, language, takeaway, key_points, truncated, created_at';

let target: { id: string; title: string } | null = null;

beforeAll(async () => {
  const { data } = await client.from('summaries').select('id, title').limit(1);
  target = data?.[0] ?? null;
});

describe(`the publishable key on ${new URL(url).host}`, () => {
  test('summaries can be read', async () => {
    const { data, error, status } = await client
      .from('summaries')
      .select(COLUMNS)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(100);
    console.log(
      `select summaries: status ${status}, ${data?.length} rows, error ${error?.code ?? 'none'}`,
    );
    expect(error).toBeNull();
    expect(Array.isArray(data)).toBe(true);
    expect(
      target,
      'the project needs at least one row for the update and delete checks',
    ).not.toBeNull();
  });

  test('nothing can be inserted into summaries', async () => {
    const { data, error, status } = await client
      .from('summaries')
      .insert({
        url: 'https://proof.example/3/access-test-insert',
        title: 'Refused',
        language: 'en',
        takeaway: 'Refused.',
        key_points: ['a', 'b', 'c'],
        truncated: false,
      })
      .select('id');
    console.log(`insert summaries: status ${status}, error ${error?.code}: ${error?.message}`);
    expect(data).toBeNull();
    expect(error?.code).toBe('42501'); // insufficient_privilege
  });

  test('nothing in summaries can be updated', async () => {
    const { data, error, status } = await client
      .from('summaries')
      .update({ title: 'Changed by the publishable key' })
      .eq('id', target!.id)
      .select('id');
    console.log(`update summaries: status ${status}, error ${error?.code}: ${error?.message}`);
    expect(data).toBeNull();
    expect(error?.code).toBe('42501');
    const again = await client.from('summaries').select('title').eq('id', target!.id).single();
    expect(again.data?.title).toBe(target!.title);
  });

  test('nothing in summaries can be deleted', async () => {
    const { data, error, status } = await client
      .from('summaries')
      .delete()
      .eq('id', target!.id)
      .select('id');
    console.log(`delete summaries: status ${status}, error ${error?.code}: ${error?.message}`);
    expect(data).toBeNull();
    expect(error?.code).toBe('42501');
    const again = await client.from('summaries').select('id').eq('id', target!.id);
    expect(again.data).toHaveLength(1);
  });

  for (const table of ['rate_counters', 'article_texts']) {
    test(`private.${table} cannot be reached through the Data API`, async () => {
      // As its own schema: the Data API does not expose private.
      const asSchema = await client.schema('private').from(table).select('*').limit(1);
      console.log(
        `select private.${table}: status ${asSchema.status}, error ${asSchema.error?.code}: ${asSchema.error?.message}`,
      );
      expect(asSchema.data).toBeNull();
      expect(asSchema.error?.code).toBe('PGRST106'); // schema not exposed
      // Nor under the same name in public.
      const inPublic = await client.from(table).select('*').limit(1);
      console.log(
        `select public.${table}: status ${inPublic.status}, error ${inPublic.error?.code}: ${inPublic.error?.message}`,
      );
      expect(inPublic.data).toBeNull();
      expect(inPublic.error?.code).toBe('PGRST205'); // no such table
      // Nor written to.
      const write = await client.schema('private').from(table).insert({}).select();
      console.log(`insert private.${table}: status ${write.status}, error ${write.error?.code}`);
      expect(write.data).toBeNull();
      expect(write.error?.code).toBe('PGRST106');
    });
  }
});
