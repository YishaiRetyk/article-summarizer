import { execFileSync, spawnSync } from 'node:child_process';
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

test('--staged reads what is staged for the commit, not what is on disk', () => {
  const git = (...args) => execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8' });
  const staged = () =>
    spawnSync(process.execPath, [script, '--staged', directory], { encoding: 'utf8' });
  git('init', '--quiet');
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing\n');
  git('add', 'CLAUDE.md', 'AGENTS.md');
  expect(staged().status).toBe(0);

  // Stage a differing copy, then put the file on disk back: the two files on disk are equal
  // again, and the commit would still record the difference.
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing, edited\n');
  git('add', 'AGENTS.md');
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing\n');
  expect(run(directory).status).toBe(0);
  expect(staged().status).toBe(1);
  expect(staged().stderr).toContain('AGENTS.md differs from CLAUDE.md');
});

test('--staged exits 1 when one of the two is not staged', () => {
  execFileSync('git', ['-C', directory, 'init', '--quiet']);
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  execFileSync('git', ['-C', directory, 'add', 'CLAUDE.md']);
  const result = spawnSync(process.execPath, [script, '--staged', directory], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AGENTS.md');
});

test('this repo passes its own check', () => {
  expect(run(fileURLToPath(new URL('..', import.meta.url))).status).toBe(0);
});
