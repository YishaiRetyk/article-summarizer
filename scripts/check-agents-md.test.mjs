import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';

const script = fileURLToPath(new URL('./check-agents-md.mjs', import.meta.url));
const run = (directory) => spawnSync(process.execPath, [script, directory], { encoding: 'utf8' });

let directory;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'agents-md-'));
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

test('exits 0 when AGENTS.md is a byte copy of CLAUDE.md', () => {
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing\n');
  expect(run(directory).status).toBe(0);
});

test('exits 1 when AGENTS.md differs from CLAUDE.md', () => {
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing, edited\n');
  const result = run(directory);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AGENTS.md differs from CLAUDE.md');
});

test('exits 1 when the only difference is one trailing newline', () => {
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing\n\n');
  expect(run(directory).status).toBe(1);
});

test('exits 1 when AGENTS.md is missing', () => {
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  const result = run(directory);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AGENTS.md');
});

test('this repo passes its own check', () => {
  expect(run(fileURLToPath(new URL('..', import.meta.url))).status).toBe(0);
});
