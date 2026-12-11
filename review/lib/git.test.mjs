// The git commands the script relies on, run for real in scratch repositories.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { parseDiff, pathsIn } from './diff.mjs';
import { createExec } from './exec.mjs';
import {
  addWorktree,
  filesTouchedSince,
  headOfPullRequest,
  isAncestor,
  measureAtCommit,
  mergeBase,
  readDiff,
  removeWorktree,
  repositoryOfOrigin,
} from './git.mjs';

let repo;
let exec;
const git = (...args) =>
  execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args],
    { encoding: 'utf8' },
  ).trim();
const write = (path, content) => writeFileSync(join(repo, path), content);
const commit = (message) => {
  git('add', '--all');
  git('commit', '--quiet', '--message', message);
  return git('rev-parse', 'HEAD');
};

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'review-git-'));
  git('init', '--quiet', '--initial-branch=main');
  exec = createExec(repo);
});
afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe('readDiff', () => {
  test('is the diff from the merge base to the head, with renames', () => {
    write('kept.txt', 'one\ntwo\nthree\nfour\nfive\n');
    const base = commit('base');
    git('checkout', '--quiet', '-b', 'work');
    git('mv', 'kept.txt', 'moved.txt');
    write('added.txt', 'new line\n');
    const head = commit('work');
    git('checkout', '--quiet', 'main');
    write('elsewhere.txt', 'main moved on\n');
    const mainTip = commit('main moves on');

    const sections = parseDiff(readDiff(exec, mainTip, head));
    expect(pathsIn(sections).sort()).toEqual(['added.txt', 'kept.txt', 'moved.txt']);
    expect(sections.find(({ path }) => path === 'added.txt').added).toEqual([
      { line: 1, text: 'new line' },
    ]);
    expect(base).not.toBe(mainTip);
  });

  test('shows the lines of a text file even when an attribute marks it as binary', () => {
    write('notes.md', 'first\n');
    const base = commit('base');
    write('.gitattributes', '*.md binary\n');
    write('notes.md', 'first\nsecond, added under the attribute\n');
    const head = commit('mark markdown as binary and add a line');

    expect(git('diff', base, head, '--', 'notes.md')).toContain('Binary files');
    const notes = parseDiff(readDiff(exec, base, head)).find(({ path }) => path === 'notes.md');
    expect(notes.binary).toBe(false);
    expect(notes.added).toEqual([{ line: 2, text: 'second, added under the attribute' }]);
  });

  test('keeps the a/ and b/ prefixes whatever the user configured', () => {
    write('file.txt', 'one\n');
    const base = commit('base');
    write('file.txt', 'one\ntwo\n');
    const head = commit('more');
    git('config', 'diff.noprefix', 'true');
    expect(readDiff(exec, base, head)).toContain('diff --git a/file.txt b/file.txt');
  });

  test('marks a real binary file as binary', () => {
    write('file.txt', 'one\n');
    const base = commit('base');
    writeFileSync(join(repo, 'shot.png'), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
    const head = commit('add a picture');
    const [shot] = parseDiff(readDiff(exec, base, head));
    expect(shot).toMatchObject({ path: 'shot.png', binary: true });
  });

  test('refuses anything that is not a full commit id', () => {
    expect(() => readDiff(exec, 'main', 'HEAD')).toThrow(/Not a commit id/);
    expect(() => readDiff(exec, '--output=/somewhere', 'a'.repeat(40))).toThrow(/Not a commit id/);
  });
});

describe('filesTouchedSince', () => {
  test('lists a file that was changed and then changed back', () => {
    write('app.txt', 'as captured\n');
    const captured = commit('the commit the proof was captured against');
    write('app.txt', 'changed\n');
    commit('change the app');
    write('app.txt', 'as captured\n');
    commit('change it back');
    write('proof.txt', 'evidence\n');
    const head = commit('add the proof');

    expect(git('diff', '--name-only', captured, head)).toBe('proof.txt');
    expect(filesTouchedSince(exec, repo, captured, head)).toEqual(['app.txt', 'proof.txt']);
  });

  test('lists what a merge brought in', () => {
    write('app.txt', 'base\n');
    commit('base');
    git('checkout', '--quiet', '-b', 'work');
    write('work.txt', 'work\n');
    const captured = commit('the commit the proof was captured against');
    git('checkout', '--quiet', 'main');
    write('from-main.txt', 'main\n');
    commit('main moves on');
    git('checkout', '--quiet', 'work');
    git('merge', '--quiet', '--no-edit', 'main');
    const head = git('rev-parse', 'HEAD');
    expect(filesTouchedSince(exec, repo, captured, head)).toContain('from-main.txt');
  });

  test('is empty when the commit is the head', () => {
    write('app.txt', 'base\n');
    const head = commit('base');
    expect(filesTouchedSince(exec, repo, head, head)).toEqual([]);
  });

  test('gives a name with a space or an accent as it is', () => {
    write('app.txt', 'base\n');
    const captured = commit('base');
    write('café menu.txt', 'bonjour\n');
    const head = commit('add');
    expect(filesTouchedSince(exec, repo, captured, head)).toEqual(['café menu.txt']);
  });
});

describe('isAncestor', () => {
  test('tells a commit in the history of the head from one that is not', () => {
    write('app.txt', 'base\n');
    const base = commit('base');
    git('checkout', '--quiet', '-b', 'side');
    write('side.txt', 'side\n');
    const side = commit('side');
    git('checkout', '--quiet', 'main');
    write('main.txt', 'main\n');
    const head = commit('main');
    expect(isAncestor(exec, repo, base, head)).toBe(true);
    expect(isAncestor(exec, repo, side, head)).toBe(false);
    expect(isAncestor(exec, repo, 'f'.repeat(40), head)).toBe(false);
  });
});

describe('the second route to a pull request (F1)', () => {
  const answering = (output) => {
    const calls = [];
    return { calls, exec: (command, args) => (calls.push([command, ...args]), output) };
  };

  test('the head commit is asked of the remote by the ref GitHub keeps for the pull request', () => {
    const { exec, calls } = answering(`${'a'.repeat(40)}\trefs/pull/10/head\n`);
    expect(headOfPullRequest(exec, 10)).toBe('a'.repeat(40));
    expect(calls).toEqual([
      [
        'git',
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'submodule.recurse=false',
        'ls-remote',
        'origin',
        'refs/pull/10/head',
      ],
    ]);
  });

  test('no such ref, or an answer that is not a commit id, is an error', () => {
    expect(() => headOfPullRequest(answering('').exec, 10)).toThrow(/Not a commit id/);
    expect(() => headOfPullRequest(answering('fatal: no remote\n').exec, 10)).toThrow();
  });

  test('the repository is read from the address of the origin, in either form', () => {
    for (const url of [
      'https://github.com/YishaiRetyk/article-summarizer.git',
      'https://github.com/YishaiRetyk/article-summarizer',
      'git@github.com:YishaiRetyk/article-summarizer.git',
      'ssh://git@github.com/YishaiRetyk/article-summarizer.git',
    ]) {
      expect(repositoryOfOrigin(answering(`${url}\n`).exec)).toBe('YishaiRetyk/article-summarizer');
    }
    expect(() => repositoryOfOrigin(answering('https://example.invalid/a/b.git\n').exec)).toThrow();
  });

  test('git itself answers both, for a real repository with an origin', () => {
    write('app.txt', 'base\n');
    const head = commit('base');
    git('update-ref', 'refs/pull/7/head', head);
    git('remote', 'add', 'origin', repo);
    expect(headOfPullRequest(exec, 7)).toBe(head);
    git('remote', 'set-url', 'origin', 'https://github.com/someone/something.git');
    expect(repositoryOfOrigin(exec)).toBe('someone/something');
  });
});

describe('F7: a file that the pull request deletes, as it was at the base', () => {
  test('is measured byte for byte at the commit the diff starts from', () => {
    const picture = Buffer.from('89504e470d0a1a0a0000000dff00fe', 'hex');
    writeFileSync(join(repo, 'shot.png'), picture);
    write('app.txt', 'base\n');
    const base = commit('base, with a picture');
    git('checkout', '--quiet', '-b', 'work');
    git('rm', '--quiet', 'shot.png');
    const head = commit('delete the picture');
    git('checkout', '--quiet', 'main');
    write('elsewhere.txt', 'main moves on\n');
    const mainTip = commit('main moves on');

    expect(mergeBase(exec, mainTip, head)).toBe(base);
    expect(measureAtCommit(exec, base, 'shot.png')).toEqual({
      bytes: picture.length,
      sha256: createHash('sha256').update(picture).digest('hex'),
    });
    expect(measureAtCommit(exec, head, 'shot.png')).toBeNull();
    expect(measureAtCommit(exec, base, 'never-there.png')).toBeNull();
  });
});

describe('F1: a hook that the pull request brings', () => {
  test('does not run when the worktree of its head is made', () => {
    // As in this repo after `npm ci`: hooks are looked for in .githooks of the worktree.
    git('config', 'core.hooksPath', '.githooks');
    write('app.txt', 'base\n');
    commit('base');
    const marker = join(repo, 'the-hook-ran');
    mkdirSync(join(repo, '.githooks'));
    write('.githooks/post-checkout', `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(join(repo, '.githooks/post-checkout'), 0o755);
    const head = commit('a pull request that brings a post-checkout hook');
    rmSync(marker, { force: true }); // the commit above did not run it, but be sure

    const directory = join(mkdtempSync(join(tmpdir(), 'review-worktree-')), 'checkout');
    addWorktree(exec, directory, head);
    expect(existsSync(join(directory, '.githooks/post-checkout'))).toBe(true);
    expect(existsSync(marker)).toBe(false);
    removeWorktree(exec, directory);
    rmSync(join(directory, '..'), { recursive: true, force: true });
  });
});

describe('the temporary worktree', () => {
  test('is a detached checkout of exactly the commit asked for, and can be removed', () => {
    write('app.txt', 'first\n');
    const first = commit('first');
    write('app.txt', 'second\n');
    commit('second');
    const directory = join(mkdtempSync(join(tmpdir(), 'review-worktree-')), 'checkout');
    addWorktree(exec, directory, first);
    expect(
      execFileSync('git', ['-C', directory, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    ).toBe(first);
    expect(
      execFileSync('git', ['-C', directory, 'status', '--branch', '--porcelain'], {
        encoding: 'utf8',
      }),
    ).toContain('HEAD (no branch)');
    removeWorktree(exec, directory);
    expect(git('worktree', 'list')).not.toContain(directory);
    rmSync(join(directory, '..'), { recursive: true, force: true });
  });
});
