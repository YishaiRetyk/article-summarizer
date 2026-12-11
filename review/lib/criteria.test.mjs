import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseCriteria } from './criteria.mjs';

const issue = JSON.parse(readFileSync(new URL('../fixtures/issue.json', import.meta.url), 'utf8'));

describe('parseCriteria', () => {
  test('reads the ten numbered criteria of the recorded issue', () => {
    const criteria = parseCriteria(issue.body);
    expect(criteria.map((criterion) => criterion.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(criteria[0].text).toMatch(/^`npm ci && npm run lint/);
    expect(criteria[9].text).toBe(
      "This pull request's preview shows the placeholder page: the heading, the dark ground, and `noindex`.",
    );
  });

  test('stops at the next heading, so the Proof section adds nothing', () => {
    const criteria = parseCriteria(issue.body);
    expect(criteria.at(-1).text).not.toMatch(/Criteria 1 to 4/);
  });

  test('ignores numbered lists outside the Acceptance criteria section', () => {
    const body = '## Steps\n\n1. Not a criterion.\n\n## Acceptance criteria\n\n1. The only one.\n';
    expect(parseCriteria(body)).toEqual([{ number: 1, text: 'The only one.' }]);
  });

  test('reads a body with Windows line endings', () => {
    const body = '## Acceptance criteria\r\n\r\n1. First.\r\n2. Second.\r\n\r\n## Proof\r\n';
    expect(parseCriteria(body)).toEqual([
      { number: 1, text: 'First.' },
      { number: 2, text: 'Second.' },
    ]);
  });

  test('joins a wrapped or indented line to its criterion, and drops a loose paragraph', () => {
    const body = [
      '## Acceptance criteria',
      '',
      '1. First,',
      'wrapped.',
      '',
      '   Still the first.',
      '2. Second.',
      '',
      'A note that is not a criterion.',
    ].join('\n');
    expect(parseCriteria(body)).toEqual([
      { number: 1, text: 'First, wrapped. Still the first.' },
      { number: 2, text: 'Second.' },
    ]);
  });

  test('reads an item that is indented by up to three spaces, as Markdown does', () => {
    const body = '## Acceptance criteria\n\n1. First.\n 2. Second.\n  3. Third.\n';
    expect(parseCriteria(body).map((criterion) => criterion.number)).toEqual([1, 2, 3]);
  });

  test('reads a whole list that is indented', () => {
    const body = '## Acceptance criteria\n\n  1. First.\n  2. Second.\n';
    expect(parseCriteria(body).map((criterion) => criterion.number)).toEqual([1, 2]);
  });

  test('keeps a nested numbered list inside its criterion', () => {
    const body = [
      '## Acceptance criteria',
      '',
      '1. The script does two things:',
      '   1. it posts the verdict;',
      '   2. it sets the status.',
      '2. Second.',
    ].join('\n');
    expect(parseCriteria(body)).toEqual([
      {
        number: 1,
        text: 'The script does two things: 1. it posts the verdict; 2. it sets the status.',
      },
      { number: 2, text: 'Second.' },
    ]);
  });

  test('does not take a heading or a number inside a fenced example for the real ones', () => {
    const body = [
      'Write the criteria like this:',
      '',
      '```markdown',
      '## Acceptance criteria',
      '',
      '1. An example.',
      '```',
      '',
      '## Acceptance criteria',
      '',
      '1. The first real one.',
      '2. The second real one, with an example:',
      '   ```',
      '   # not a heading',
      '   3. not a criterion',
      '   ```',
      '3. The third real one.',
      '',
      '## Proof',
    ].join('\n');
    expect(parseCriteria(body).map((criterion) => criterion.number)).toEqual([1, 2, 3]);
    expect(parseCriteria(body)[1].text).toContain('# not a heading');
  });

  test('throws when two headings outside any example say Acceptance criteria', () => {
    const body =
      '## Acceptance criteria\n\n1. One.\n\n## Acceptance criteria\n\n1. One.\n2. Two.\n';
    expect(() => parseCriteria(body)).toThrow(/more than one/);
  });

  test('does not take a line indented as code for the heading', () => {
    expect(() => parseCriteria('    ## Acceptance criteria\n\n1. One.\n')).toThrow(
      /no "Acceptance criteria"/,
    );
  });

  test('a heading indented into a criterion belongs to it, and the criteria after it are still read', () => {
    const body = [
      '## Acceptance criteria',
      '',
      '1. The page has two parts:',
      '   ### The form',
      '   and the list.',
      '2. Second.',
      '  ## Proof',
      '3. Not a criterion: the heading above, indented by less than the item, ended the section.',
    ].join('\n');
    expect(parseCriteria(body)).toEqual([
      { number: 1, text: 'The page has two parts: ### The form and the list.' },
      { number: 2, text: 'Second.' },
    ]);
  });

  test('F4: a deeper subheading under Acceptance criteria does not end the list', () => {
    const body = [
      '## Acceptance criteria',
      '',
      '1. First.',
      '',
      '### Deployment',
      '',
      '2. Second.',
      '',
      '## Proof',
      '',
      '3. Not a criterion.',
    ].join('\n');
    expect(parseCriteria(body)).toEqual([
      { number: 1, text: 'First.' },
      { number: 2, text: 'Second.' },
    ]);
  });

  test('F3 of round 2: the first item after a deeper heading starts a list, however it is indented', () => {
    const body = [
      '## Acceptance criteria',
      '',
      '1. First.',
      '',
      '### Deployment',
      '',
      '   2. Second, indented three spaces.',
      '',
      '## Proof',
    ].join('\n');
    expect(parseCriteria(body)).toEqual([
      { number: 1, text: 'First.' },
      { number: 2, text: 'Second, indented three spaces.' },
    ]);
  });

  test('a heading of the same level, or of a higher one, ends the list', () => {
    const same = '### Acceptance criteria\n\n1. One.\n\n### Proof\n\n2. Not one.\n';
    const higher = '### Acceptance criteria\n\n1. One.\n\n## Notes\n\n2. Not one.\n';
    expect(parseCriteria(same).map((criterion) => criterion.number)).toEqual([1]);
    expect(parseCriteria(higher).map((criterion) => criterion.number)).toEqual([1]);
  });

  test('throws when the heading is missing', () => {
    expect(() => parseCriteria('1. A list with no heading.')).toThrow(/no "Acceptance criteria"/);
  });

  test('throws when the section has no numbered item', () => {
    expect(() => parseCriteria('## Acceptance criteria\n\n- A bullet.\n')).toThrow(/no numbered/);
  });

  test('throws when two criteria carry the same number', () => {
    expect(() => parseCriteria('## Acceptance criteria\n\n1. One.\n1. One again.\n')).toThrow(
      /alike/,
    );
  });

  test('throws on an empty body', () => {
    expect(() => parseCriteria(null)).toThrow();
  });
});
