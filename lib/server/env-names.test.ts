import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * The environment's names are fixed by .env.example, and the README's table lists the same
 * ones (issue #9, criterion 5). The app's code reads exactly those names, no more and no fewer.
 */
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '../..');

function namesInEnvExample(): string[] {
  return readFileSync(join(ROOT, '.env.example'), 'utf8')
    .split('\n')
    .map((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
    .filter((name): name is string => name !== undefined)
    .sort();
}

function namesInReadmeTable(): string[] {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const section = readme.split(/^## /m).find((part) => part.startsWith('Environment variables'));
  if (section === undefined) throw new Error('The README has no "Environment variables" section.');
  return [...section.matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/gm)].map((m) => m[1]).sort();
}

const SOURCE = /\.(ts|tsx|js|jsx|mjs)$/;
const TEST = /\.(test|access|bundle)\.[jt]sx?$/;

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.') || name === 'testing') return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return SOURCE.test(name) && !TEST.test(name) ? [path] : [];
  });
}

/** Names the app reads: `process.env.X` anywhere, and `env.X` in the server's config reader. */
function namesReadByTheApp(): Map<string, string[]> {
  const read = new Map<string, string[]>();
  const files = [
    ...['app', 'lib', 'components'].flatMap((dir) => sourceFiles(join(ROOT, dir))),
    ...['instrumentation-client.ts', 'instrumentation.ts', 'next.config.ts']
      .map((file) => join(ROOT, file))
      .filter((path) => existsSync(path)),
  ];
  for (const path of files) {
    for (const match of readFileSync(path, 'utf8').matchAll(/\benv\.([A-Z][A-Z0-9_]*)\b/g)) {
      read.set(match[1], [...(read.get(match[1]) ?? []), relative(ROOT, path)]);
    }
  }
  return read;
}

describe('Environment variables (issue #9, criterion 5)', () => {
  test('the README table names exactly the variables of .env.example', () => {
    expect(namesInReadmeTable()).toEqual(namesInEnvExample());
  });

  test('every variable the app reads is in .env.example', () => {
    const fixed = new Set(namesInEnvExample());
    const missing = [...namesReadByTheApp()].filter(([name]) => !fixed.has(name));
    expect(missing).toEqual([]);
  });

  test('every variable of .env.example is read by the app: no other', () => {
    const read = namesReadByTheApp();
    expect(namesInEnvExample().filter((name) => !read.has(name))).toEqual([]);
  });

  test('the scan finds what the routes read', () => {
    const read = namesReadByTheApp();
    for (const name of ['CRON_SECRET', 'SUPABASE_SECRET_KEY', 'NEXT_PUBLIC_SUPABASE_URL']) {
      expect(read.has(name), name).toBe(true);
    }
  });
});
