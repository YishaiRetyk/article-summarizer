import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { REPO, recorded } from './fixtures.mjs';
import { normalisePullRequest } from './github.mjs';
import { contextPackOf } from './pack.mjs';
import { contextPackProblems, namedSections, readSections } from './spec.mjs';

const spec = readFileSync(new URL('../../docs/spec.md', import.meta.url), 'utf8');
const line = (rest) => `**Spec sections that bind this pull request:** ${rest}`;

describe('namedSections', () => {
  test('reads the line of the recorded pull request', () => {
    const contextPack = contextPackOf(normalisePullRequest(recorded.pullRequest(), REPO).body);
    expect(contextPack).toContain(
      'sections 4, 12, 13 (13.1 to 13.7), 17 (items 1 and 2), 18 (item 11) and 19.',
    );
    expect(namedSections(contextPack)).toEqual(['4', '12', '13', '17', '18', '19']);
  });

  test('a whole number is the whole section; what stands in brackets is not read', () => {
    expect(namedSections(line('17 (items 1 and 2), 18 (item 11).'))).toEqual(['17', '18']);
  });

  test('x.y is that subsection', () => {
    expect(namedSections(line('`docs/spec.md` sections 6.3, 6.5 and 9.3.'))).toEqual([
      '6.3',
      '6.5',
      '9.3',
    ]);
  });

  test('a subsection of a section that is named whole is not named again', () => {
    expect(namedSections(line('13, 13.4 and 6.8'))).toEqual(['13', '6.8']);
  });

  test('"a to b" names every section from a to b', () => {
    expect(namedSections(line('6 to 8, and 9.1 to 9.3'))).toEqual([
      '6',
      '7',
      '8',
      '9.1',
      '9.2',
      '9.3',
    ]);
  });

  test('an appendix is named by its letter', () => {
    expect(namedSections(line('8, Appendix A and appendix B.'))).toEqual(['8', 'A', 'B']);
  });

  test('reads a line that wraps, and stops at the next field', () => {
    const contextPack = [
      '**Issue:** #3',
      '',
      line('4,'),
      '12 and 13.',
      '**Prior rulings that apply:** none of 1, 2 or 3.',
    ].join('\n');
    expect(namedSections(contextPack)).toEqual(['4', '12', '13']);
  });

  test('names nothing when the line is missing or empty', () => {
    expect(namedSections('**Issue:** #3\n\nSections 4 and 5 are nice.')).toEqual([]);
    expect(namedSections(line('none.'))).toEqual([]);
    expect(namedSections(null)).toEqual([]);
  });
});

describe('contextPackProblems', () => {
  test('none for the recorded pull request', () => {
    const contextPack = contextPackOf(normalisePullRequest(recorded.pullRequest(), REPO).body);
    expect(contextPackProblems(contextPack)).toEqual([]);
  });

  test('says so when there is no context pack', () => {
    expect(contextPackProblems(null)).toEqual([
      'The pull request description has no Context pack section.',
    ]);
  });

  test('says so when the line that names the spec sections is missing', () => {
    expect(contextPackProblems('**Issue:** #3\n\n**Prior rulings that apply:** none.')).toEqual([
      'The context pack has no "Spec sections that bind this pull request" line.',
    ]);
  });

  test('a line that names no section is still that line', () => {
    expect(contextPackProblems(line('none.'))).toEqual([]);
  });
});

describe('readSections, on the build spec itself', () => {
  test('takes a whole section with its subsections, up to the next section', () => {
    const { found, missing } = readSections(spec, ['13']);
    expect(missing).toEqual([]);
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe('13');
    expect(found[0].text).toMatch(/^## 13\. The pipeline\n/);
    expect(found[0].text).toContain('### 13.4 The gate');
    expect(found[0].text).toContain('### 13.7 Housekeeping');
    expect(found[0].text).not.toContain('## 14. Setup record');
  });

  test('takes one subsection, up to the next heading', () => {
    const { found } = readSections(spec, ['13.6']);
    expect(found[0].text).toMatch(/^### 13\.6 Proof\n/);
    expect(found[0].text).toContain('`proof/<issue number>/manifest.json`');
    expect(found[0].text).not.toContain('### 13.7');
  });

  test('gives the sections in the order of the spec, whatever the order they were named in', () => {
    const { found } = readSections(spec, ['19', '4', '13.4']);
    expect(found.map((section) => section.id)).toEqual(['4', '13.4', '19']);
  });

  test('takes an appendix whole, and a # line inside its fenced prompts ends nothing', () => {
    const { found, missing } = readSections(spec, ['A']);
    expect(missing).toEqual([]);
    expect(found[0].text).toMatch(/^## Appendix A: prompts and schemas\n/);
    expect(found[0].text).toContain('### A.6 Follow-up: schema');
    expect(found[0].text).not.toContain('## Appendix B');
  });

  test('says which named sections the spec does not have', () => {
    const { found, missing } = readSections(spec, ['4', '27', '13.9', 'Q']);
    expect(found.map((section) => section.id)).toEqual(['4']);
    expect(missing).toEqual(['27', '13.9', 'Q']);
  });

  test('every named section is missing when there is no spec', () => {
    expect(readSections(null, ['4', '13'])).toEqual({ found: [], missing: ['4', '13'] });
  });

  test('carries every section the recorded pull request names', () => {
    const named = ['4', '12', '13', '17', '18', '19'];
    const { found, missing } = readSections(spec, named);
    expect(missing).toEqual([]);
    expect(found.map((section) => section.id)).toEqual(named);
    expect(found.at(-1).text).toContain('The reviewer sees only the review pack');
  });
});

describe('a heading inside a fenced block of a spec', () => {
  test('neither opens nor ends a section', () => {
    const small = [
      '## 1. One',
      '',
      '```',
      '## 2. Not a section',
      '```',
      '',
      'Still one.',
      '',
      '## 2. Two',
      '',
      'Two.',
    ].join('\n');
    const { found } = readSections(small, ['1', '2']);
    expect(found.map((section) => section.id)).toEqual(['1', '2']);
    expect(found[0].text).toContain('Still one.');
    expect(found[1].text).toBe('## 2. Two\n\nTwo.');
  });
});
