import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseDiff, pathsIn } from './diff.mjs';

const diff = readFileSync(new URL('../fixtures/sample.diff', import.meta.url), 'utf8');
const sections = parseDiff(diff);
const section = (path) => sections.find((candidate) => candidate.path === path);

describe('parseDiff, on a diff recorded from git', () => {
  test('makes one section per file, in order', () => {
    expect(sections.map((candidate) => candidate.path)).toEqual([
      'app/added.txt',
      'app/new-name.mjs',
      'app/notes.txt',
      'app/shot.png',
      'docs/café menu.md',
      'docs/plain.txt',
      'docs/removed.md',
    ]);
  });

  test('numbers added lines as in the new file, across hunks', () => {
    expect(section('app/notes.txt').added).toEqual([
      { line: 2, text: 'line two, changed' },
      { line: 11, text: 'line eleven, changed' },
      { line: 13, text: 'appended' },
    ]);
  });

  test('counts the removed lines of each file', () => {
    expect(sections.map((candidate) => [candidate.path, candidate.removed])).toEqual([
      ['app/added.txt', 0],
      ['app/new-name.mjs', 1],
      ['app/notes.txt', 2],
      ['app/shot.png', 0],
      ['docs/café menu.md', 0],
      ['docs/plain.txt', 0],
      ['docs/removed.md', 1],
    ]);
  });

  test('keeps an added line that looks like a header', () => {
    expect(section('app/added.txt').added.at(-1)).toEqual({ line: 3, text: '+++ not a header' });
  });

  test('records the old name of a renamed file', () => {
    expect(section('app/new-name.mjs').previousPath).toBe('review/old-name.mjs');
    expect(section('app/new-name.mjs').added).toEqual([{ line: 2, text: 'export const b = 20;' }]);
  });

  test('has no added line for a binary file, a deleted file or a missing final newline', () => {
    expect(section('app/shot.png').added).toEqual([]);
    expect(section('docs/removed.md').added).toEqual([]);
    expect(section('docs/plain.txt').added).toEqual([{ line: 1, text: 'no newline at end' }]);
  });

  test('keeps each section as git wrote it, so the sections join back into the diff', () => {
    expect(sections.map((candidate) => candidate.text).join('\n')).toBe(diff);
  });

  test('marks a file that git reports as binary, and no other', () => {
    expect(sections.filter((candidate) => candidate.binary).map(({ path }) => path)).toEqual([
      'app/shot.png',
    ]);
  });

  test('marks a file whose lines hold a NUL byte as binary, and still keeps its added lines', () => {
    const withNul = [
      'diff --git a/app/blob.bin b/app/blob.bin',
      '--- /dev/null',
      '+++ b/app/blob.bin',
      '@@ -0,0 +1,2 @@',
      '+\u0089PNG\u0000\u0000',
      '+more bytes',
    ].join('\n');
    const [blob] = parseDiff(withNul);
    expect(blob.binary).toBe(true);
    expect(blob.added.at(-1)).toEqual({ line: 2, text: 'more bytes' });
  });

  test('is empty for an empty diff', () => {
    expect(parseDiff('')).toEqual([]);
  });
});

describe('pathsIn', () => {
  test('lists every path once, old names included', () => {
    expect(pathsIn(sections)).toEqual([
      'app/added.txt',
      'app/new-name.mjs',
      'review/old-name.mjs',
      'app/notes.txt',
      'app/shot.png',
      'docs/café menu.md',
      'docs/plain.txt',
      'docs/removed.md',
    ]);
  });
});
