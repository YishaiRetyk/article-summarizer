import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseDiff, pathsIn } from './diff.mjs';
import {
  PRIVATE_TERM_CODE,
  PRIVATE_TERM_DESCRIPTION,
  describeMatch,
  findPrivateTerms,
  parseTerms,
  sayWithout,
} from './private-terms.mjs';

const diff = readFileSync(new URL('../fixtures/sample.diff', import.meta.url), 'utf8');
const sections = parseDiff(diff);
const paths = pathsIn(sections);
const find = (termsText) => findPrivateTerms({ terms: parseTerms(termsText), paths, sections });

describe('parseTerms', () => {
  test('reads one term per line, skipping comments and blank lines, and keeps the line number', () => {
    expect(parseTerms('# people\nAcme Corp\n\n  # indented comment\n  Zeta  \r\n')).toEqual([
      { term: 'Acme Corp', line: 2 },
      { term: 'Zeta', line: 5 },
    ]);
  });

  test('reads a term that starts with # when it is written with a backslash', () => {
    expect(parseTerms('#comment\n\\#launch-day\n')).toEqual([{ term: '#launch-day', line: 2 }]);
  });
});

describe('findPrivateTerms', () => {
  test('finds a term in an added line, with the file and the line number in the new file', () => {
    expect(find('ELEVEN, CHANGED')).toEqual([
      { kind: 'line', path: 'app/notes.txt', fileNumber: 4, line: 11, termLine: 1 },
    ]);
  });

  test('ignores case in both directions', () => {
    expect(find('Second Added LINE')).toHaveLength(1);
    expect(find('bonjour')).toHaveLength(1);
  });

  test('ignores case where lower case depends on the place in the word', () => {
    const greek = parseDiff(
      'diff --git a/notes.txt b/notes.txt\n--- /dev/null\n+++ b/notes.txt\n@@ -0,0 +1,2 @@\n+ΟΣΑ\n+Straße',
    );
    const inGreek = (termsText) =>
      findPrivateTerms({ terms: parseTerms(termsText), paths: pathsIn(greek), sections: greek });
    expect(inGreek('ΟΣ')).toHaveLength(1); // a final sigma in the term, a medial one in the line
    expect(inGreek('ος')).toHaveLength(1);
    expect(inGreek('STRASSE')).toHaveLength(1);
    expect(inGreek('STRAẞE')).toHaveLength(1); // a capital sharp S in the term
    const capital = parseDiff(
      'diff --git a/notes.txt b/notes.txt\n--- /dev/null\n+++ b/notes.txt\n@@ -0,0 +1,1 @@\n+STRAẞE',
    );
    expect(
      findPrivateTerms({ terms: parseTerms('Straße'), paths: pathsIn(capital), sections: capital }),
    ).toHaveLength(1);
  });

  test('F7: finds a literal match that normalizing the line would hide', () => {
    // "Cafe" followed by a combining acute accent: normalized, the line reads CAFÉ.
    const accented = parseDiff(
      'diff --git a/notes.txt b/notes.txt\n--- /dev/null\n+++ b/notes.txt\n@@ -0,0 +1,1 @@\n+Cafe\u0301 opens at nine',
    );
    const inAccented = (termsText) =>
      findPrivateTerms({
        terms: parseTerms(termsText),
        paths: pathsIn(accented),
        sections: accented,
      });
    expect(inAccented('Cafe')).toEqual([
      { kind: 'line', path: 'notes.txt', fileNumber: 1, line: 1, termLine: 1 },
    ]);
    expect(inAccented('café')).toHaveLength(1); // and the composed form still matches
    expect(inAccented('CAFE\u0301')).toHaveLength(1);
  });

  test('does not look at removed lines or context lines', () => {
    expect(find('gone')).toEqual([]);
    expect(find('line seven')).toEqual([]);
    expect(find('export const b = 2;')).toEqual([]);
  });

  test('reads an added line that begins with plus signs as an added line', () => {
    expect(find('not a header')).toEqual([
      { kind: 'line', path: 'app/added.txt', fileNumber: 1, line: 3, termLine: 1 },
    ]);
  });

  test('finds a term in a changed file name, the old name of a rename included', () => {
    expect(find('old-name')).toEqual([{ kind: 'name', path: null, fileNumber: 3, termLine: 1 }]);
    expect(find('shot.png')).toEqual([{ kind: 'name', path: null, fileNumber: 5, termLine: 1 }]);
  });

  test('finds a term in a file name that git wrote quoted', () => {
    expect(find('café')).toEqual([{ kind: 'name', path: null, fileNumber: 6, termLine: 1 }]);
  });

  test('never names a file whose own name holds a term', () => {
    const matches = find('notes\nappended');
    expect(matches).toEqual([
      { kind: 'name', path: null, fileNumber: 4, termLine: 1 },
      { kind: 'line', path: null, fileNumber: 4, line: 13, termLine: 2 },
    ]);
  });

  test('reads every added line of a file that holds a NUL byte, and its name', () => {
    const blob = parseDiff(
      'diff --git a/app/blob.bin b/app/blob.bin\n--- /dev/null\n+++ b/app/blob.bin\n@@ -0,0 +1,2 @@\n+\u0000\u0001\u0002\n+zebra crossing',
    );
    const inBlob = (termsText) =>
      findPrivateTerms({ terms: parseTerms(termsText), paths: pathsIn(blob), sections: blob });
    expect(blob[0].binary).toBe(true);
    expect(inBlob('zebra')).toEqual([
      { kind: 'line', path: 'app/blob.bin', fileNumber: 1, line: 2, termLine: 1 },
    ]);
    expect(inBlob('blob.bin')).toEqual([{ kind: 'name', path: null, fileNumber: 1, termLine: 1 }]);
  });

  test('finds nothing with an empty denylist', () => {
    expect(find('# only a comment\n\n')).toEqual([]);
  });
});

describe('F8: what the check says is itself checked against the denylist', () => {
  test('the usual description, when no term occurs in it', () => {
    expect(sayWithout(parseTerms('zebra'), PRIVATE_TERM_DESCRIPTION, PRIVATE_TERM_CODE)).toBe(
      PRIVATE_TERM_DESCRIPTION,
    );
  });

  test('a fixed code, when a term is a word of the usual description', () => {
    for (const word of ['found', 'PRIVATE term', 'Reviewed', 'pull request']) {
      const said = sayWithout(parseTerms(word), PRIVATE_TERM_DESCRIPTION, PRIVATE_TERM_CODE);
      expect(said).toBe(PRIVATE_TERM_CODE);
      expect(said.toLowerCase()).not.toContain(word.toLowerCase());
    }
  });

  test('nothing at all, when a term occurs in the code too', () => {
    const terms = parseTerms(`found\n${PRIVATE_TERM_CODE.slice(0, 2)}`);
    expect(sayWithout(terms, PRIVATE_TERM_DESCRIPTION, PRIVATE_TERM_CODE)).toBe('');
  });

  test('the line printed for a match falls back the same way', () => {
    const match = { kind: 'line', path: 'app/notes.txt', fileNumber: 4, line: 11, termLine: 1 };
    expect(describeMatch(match, parseTerms('zebra'))).toBe(
      'Private term (line 1 of the terms file) in app/notes.txt, added line 11.',
    );
    const coded = describeMatch(match, parseTerms('added line'));
    expect(coded.toLowerCase()).not.toContain('added line');
    expect(coded).toBe(`${PRIVATE_TERM_CODE} 1 4 11`);
    expect(describeMatch(match, parseTerms('added line\n11'))).toBe('');
  });
});

describe('what the check says', () => {
  const termsText = 'notes\nAPPENDED\nfirst added\ncafé\nold-name';
  const terms = parseTerms(termsText).map(({ term }) => term.toLowerCase());

  test('the failing status description never holds a term, whatever the term is', () => {
    expect(PRIVATE_TERM_DESCRIPTION).toBe(
      'A private term was found in this pull request; it was not reviewed.',
    );
    for (const term of terms) expect(PRIVATE_TERM_DESCRIPTION.toLowerCase()).not.toContain(term);
  });

  test('the lines printed locally give the place and never a term or the line itself', () => {
    const matches = find(termsText);
    expect(matches.length).toBeGreaterThanOrEqual(5);
    const printed = matches.map((match) => describeMatch(match));
    for (const line of printed) {
      for (const term of terms) expect(line.toLowerCase()).not.toContain(term);
    }
    expect(printed).toContain(
      'Private term (line 3 of the terms file) in app/added.txt, added line 1.',
    );
    expect(printed).toContain(
      'Private term (line 1 of the terms file) in the name of changed file number 4 (its name is private).',
    );
    expect(printed).toContain(
      'Private term (line 2 of the terms file) in changed file number 4 (its name is private), added line 13.',
    );
  });
});
