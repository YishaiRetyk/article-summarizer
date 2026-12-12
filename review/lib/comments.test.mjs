import { describe, expect, test } from 'vitest';
import { fenceFor, fenced, nextRound, rulingsIn, verdictComment } from './comments.mjs';
import { text } from './fixtures.mjs';

const comments = text.comments
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const by = (authorAssociation, body) => ({ authorAssociation, body });

describe('nextRound', () => {
  test('counts the verdicts of both reviewers in one sequence (issue 25)', () => {
    const verdicts = [
      verdictComment({ reviewer: 'gpt-6.2-sol', round: 1, sha: 'a', raw: '{}' }),
      verdictComment({ reviewer: 'gemini-4-neon-high', round: 2, sha: 'b', raw: '{}' }),
    ].map((body) => by('OWNER', body));
    expect(nextRound(verdicts)).toBe(3);
  });

  test('is 1 on a pull request with no verdict yet', () => {
    expect(nextRound([])).toBe(1);
    expect(nextRound([by('OWNER', 'A plain comment.')])).toBe(1);
  });

  test('is one more than the number of earlier verdict comments', () => {
    expect(nextRound(comments)).toBe(2);
    expect(
      nextRound([...comments, by('OWNER', '**Verdict** (reviewer: x), round 2, commit y')]),
    ).toBe(3);
  });

  test('does not count a triage, a ruling, or a verdict quoted further down a comment', () => {
    const others = [
      by('OWNER', '**Triage** (orchestrator), round 1, commit abc'),
      by('OWNER', '**Ruling** (meta-orchestrator)'),
      by('OWNER', 'As the reviewer said:\n**Verdict** (reviewer: x), round 1, commit y'),
    ];
    expect(nextRound(others)).toBe(1);
  });

  test('does not count a verdict posted by someone without access to the repo', () => {
    expect(nextRound([by('NONE', '**Verdict** (reviewer: x), round 9, commit y')])).toBe(1);
  });
});

describe('rulingsIn', () => {
  test('returns the rulings posted by people with access to the repo, in order', () => {
    expect(rulingsIn(comments)).toEqual([
      '**Ruling** (meta-orchestrator)\n\n- F1: overruled. Basis: scope. The issue asks for one heading and names no footer.',
    ]);
  });

  test('accepts the owner and a collaborator, and nobody else', () => {
    const ruling = '**Ruling** (meta-orchestrator)\n\n- F3: upheld.';
    const all = [
      'OWNER',
      'COLLABORATOR',
      'MEMBER',
      'CONTRIBUTOR',
      'FIRST_TIME_CONTRIBUTOR',
      'NONE',
    ];
    expect(rulingsIn(all.map((association) => by(association, ruling)))).toHaveLength(2);
  });
});

describe('the fence around the verdict', () => {
  test('is three backticks for text without any', () => {
    expect(fenceFor('{"verdict":"pass"}')).toBe('```');
  });

  test('is longer than the longest run of backticks in the text', () => {
    expect(fenceFor('a ``` b ````` c')).toBe('``````');
  });

  test('ends the text with exactly one newline before the closing fence', () => {
    expect(fenced('x')).toBe('```\nx\n```');
    expect(fenced('x\n')).toBe('```\nx\n```');
  });
});

describe('verdictComment', () => {
  const raw = '{\n  "verdict": "fail",\n  "findings": [],\n  "criteria": []\n}';

  test('starts with the fixed first line and carries the output byte for byte', () => {
    const comment = verdictComment({ reviewer: 'gpt-6.2-sol', round: 3, sha: 'a'.repeat(40), raw });
    expect(comment).toBe(
      `**Verdict** (reviewer: gpt-6.2-sol, run by the orchestrator), round 3, commit ${'a'.repeat(40)}\n\n\`\`\`json\n${raw}\n\`\`\`\n`,
    );
  });

  test('a verdict that quotes a code fence cannot close the block early', () => {
    const quoting = '{"claim":"The README shows ```js without closing it."}';
    const comment = verdictComment({ reviewer: 'r', round: 1, sha: 'b'.repeat(40), raw: quoting });
    expect(comment).toContain(`\`\`\`\`json\n${quoting}\n\`\`\`\`\n`);
  });

  test('its own first line is counted as a verdict by nextRound', () => {
    const comment = verdictComment({ reviewer: 'r', round: 1, sha: 'c'.repeat(40), raw });
    expect(nextRound([by('OWNER', comment)])).toBe(2);
  });
});
