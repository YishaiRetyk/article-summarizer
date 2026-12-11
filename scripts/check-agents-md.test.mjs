import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { symlinkSync, unlinkSync } from 'node:fs';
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

const git = (...args) =>
  execFileSync(
    'git',
    ['-C', directory, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args],
    { encoding: 'utf8' },
  );
const committed = () =>
  spawnSync(process.execPath, [script, '--committed', directory], { encoding: 'utf8' });

test('F8: refuses AGENTS.md committed as a symbolic link to CLAUDE.md', () => {
  git('init', '--quiet');
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  symlinkSync('CLAUDE.md', join(directory, 'AGENTS.md'));
  git('add', 'CLAUDE.md', 'AGENTS.md');
  git('commit', '--quiet', '-m', 'AGENTS.md as a link');
  // Through the filesystem the two names read alike; what git stores is a link, not a copy.
  const result = committed();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AGENTS.md is not a regular file');
});

test('F8: refuses a symbolic link on disk too', () => {
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  symlinkSync('CLAUDE.md', join(directory, 'AGENTS.md'));
  const result = run(directory);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AGENTS.md is not a regular file');
});

test('--committed compares what the commit holds, not what is on disk', () => {
  git('init', '--quiet');
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing, as committed\n');
  git('add', 'CLAUDE.md', 'AGENTS.md');
  git('commit', '--quiet', '-m', 'two different files');
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing\n'); // equal on disk, not in the commit
  expect(run(directory).status).toBe(0);
  expect(committed().status).toBe(1);
  expect(committed().stderr).toContain('AGENTS.md differs from CLAUDE.md');

  git('commit', '--quiet', '--all', '-m', 'a byte copy');
  expect(committed().status).toBe(0);
});

test('--committed exits 1 when the commit lacks one of the two', () => {
  git('init', '--quiet');
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  git('add', 'CLAUDE.md');
  git('commit', '--quiet', '-m', 'only one');
  expect(committed().status).toBe(1);
});

test('--staged refuses a staged symbolic link', () => {
  git('init', '--quiet');
  writeFileSync(join(directory, 'CLAUDE.md'), '# Routing\n');
  writeFileSync(join(directory, 'AGENTS.md'), '# Routing\n');
  git('add', 'CLAUDE.md', 'AGENTS.md');
  unlinkSync(join(directory, 'AGENTS.md'));
  symlinkSync('CLAUDE.md', join(directory, 'AGENTS.md'));
  git('add', 'AGENTS.md');
  const result = spawnSync(process.execPath, [script, '--staged', directory], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AGENTS.md is not a regular file');
});

test('this repo passes its own check', () => {
  expect(run(fileURLToPath(new URL('..', import.meta.url))).status).toBe(0);
});
