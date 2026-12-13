import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * Criterion 10, the server half: no server variable's name appears in the source the browser can
 * reach. The full check, on the built client files, comes with the page (part two).
 *
 * Client-reachable source: every file under app/ outside app/api/, every file marked
 * 'use client', and every file those import by a relative path, followed to the end.
 */
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '../..');
const SERVER_VARIABLES = [
  'SUPABASE_SECRET_KEY',
  'GEMINI_API_KEY',
  'LLM_PROVIDER',
  'LLM_MODEL',
  'DAILY_REQUEST_CAP',
  'IP_HASH_SECRET',
  'FOLLOWUP_DAILY_SHARE',
  'CRON_SECRET',
];
const SOURCE = /\.(ts|tsx|js|jsx|mjs)$/;

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) return [];
    return statSync(path).isDirectory() ? files(path) : SOURCE.test(name) ? [path] : [];
  });
}

function resolveImport(from: string, specifier: string): string | null {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [
    base,
    ...['.ts', '.tsx', '.js', '/index.ts', '/index.tsx'].map((e) => base + e),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function clientReachable(): string[] {
  const all = [
    ...files(join(ROOT, 'app')),
    ...files(join(ROOT, 'lib')),
    ...files(join(ROOT, 'components')),
  ].filter((path) => !/\.test\.[jt]sx?$/.test(path));
  const roots = all.filter((path) => {
    const inApp = relative(ROOT, path).startsWith('app/');
    const inApi = relative(ROOT, path).startsWith('app/api/');
    return (inApp && !inApi) || /^\s*['"]use client['"]/m.test(readFileSync(path, 'utf8'));
  });
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const path = queue.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    for (const match of readFileSync(path, 'utf8').matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolveImport(path, match[1]);
      if (target) queue.push(target);
    }
  }
  return [...seen];
}

describe('Criterion 10 (server half): no server variable in client-reachable source', () => {
  const reachable = clientReachable();

  test('the client-reachable source is found (the page at least)', () => {
    expect(reachable.map((p) => relative(ROOT, p))).toContain('app/page.tsx');
  });

  test.each(SERVER_VARIABLES)('%s appears in no client-reachable file', (name) => {
    const holding = reachable.filter((path) => readFileSync(path, 'utf8').includes(name));
    expect(holding.map((p) => relative(ROOT, p))).toEqual([]);
  });

  test('the server modules that read secrets are marked server-only', () => {
    for (const path of [
      'lib/server/env.ts',
      'lib/server/supabase.ts',
      'lib/llm/gemini.ts',
      'lib/summarize/handler.ts',
      'lib/keep-awake/handler.ts',
      'lib/keep-awake/read.ts',
    ]) {
      expect(readFileSync(join(ROOT, path), 'utf8'), path).toMatch(/^import 'server-only';/m);
    }
  });
});
