// The command line of the review script. Only the refusals are run here: they stop before any
// command, so the script is started with no tool on its PATH, and one that got further would
// print something other than its usage line.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, test } from 'vitest';

const script = fileURLToPath(new URL('./run.mjs', import.meta.url));
const nothing = mkdtempSync(join(tmpdir(), 'no-tools-'));
afterAll(() => rmSync(nothing, { recursive: true, force: true }));

const USAGE =
  'Usage: node review/run.mjs <pull request number> [--bootstrap] [--reviewer codex|gemini]\n';
const run = (...args) =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { PATH: nothing },
    timeout: 30_000,
  });

test.each([
  ['an unknown reviewer', ['13', '--reviewer', 'claude']],
  ['a reviewer named twice', ['13', '--reviewer', 'gemini', '--reviewer', 'codex']],
  ['--reviewer with no value', ['13', '--reviewer']],
  ['--reviewer= written as one word', ['13', '--reviewer=gemini']],
])('refuses %s before anything is read or posted (issue 25, criterion 4)', (_name, args) => {
  const result = run(...args);
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe(USAGE);
});
