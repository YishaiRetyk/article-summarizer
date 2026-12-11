import { describe, expect, test } from 'vitest';
import { parseDiff } from './diff.mjs';
import { REPO, recorded, text } from './fixtures.mjs';
import { normalisePullRequest } from './github.mjs';
import { contextPackOf, fitPack, packBlocks, renderPack } from './pack.mjs';

const pullRequest = normalisePullRequest(recorded.pullRequest(), REPO);

describe('contextPackOf', () => {
  test('takes the Context pack section of the recorded description, and only it', () => {
    const pack = contextPackOf(pullRequest.body);
    expect(pack).toMatch(/^\*\*Issue:\*\* #1, Skeleton and gate\./);
    expect(pack).toMatch(/where it is tracked:\*\* the look of the page, in a later issue\.$/);
    expect(pack).not.toContain('Closes #1');
    expect(pack).not.toContain('Manifest:');
  });

  test('keeps a deeper heading and a # line inside a code fence', () => {
    const body =
      '## Context pack\n\n### Facts\n\n```sh\n# not a heading\nnpm test\n```\n\n## Proof\n\nx';
    expect(contextPackOf(body)).toBe('### Facts\n\n```sh\n# not a heading\nnpm test\n```');
  });

  test('reads Windows line endings and a bold heading', () => {
    expect(contextPackOf('## **Context pack**\r\n\r\nFacts.\r\n\r\n## Proof\r\n')).toBe('Facts.');
  });

  test('is null when the section is missing or empty', () => {
    expect(contextPackOf('## Issue\n\nCloses #1\n')).toBeNull();
    expect(contextPackOf('## Context pack\n\n## Proof\n')).toBeNull();
    expect(contextPackOf(null)).toBeNull();
  });
});

function blocks(change = {}) {
  return packBlocks({
    instructions: 'Judge only.\n',
    repo: REPO,
    pullRequest,
    issue: pullRequest.closingIssues[0],
    criteria: [
      { number: 1, text: 'First.' },
      { number: 2, text: 'Second.' },
    ],
    rulings: [],
    changedFiles: ['app/page.tsx'],
    proof: {
      manifestPath: 'proof/1/manifest.json',
      manifestText: null,
      texts: [],
      images: [],
      problems: [],
    },
    diffSections: parseDiff(text.appDiff),
    ...change,
  });
}

describe('the review pack', () => {
  test('puts the instructions first and the diff last, with everything named in between', () => {
    const prompt = renderPack(blocks());
    const order = [
      '# Review pack',
      `Pull request #2 of ${REPO}, at commit ${pullRequest.headSha}.`,
      'It closes issue #1: Skeleton and gate',
      "## The reviewer's instructions\n\nJudge only.",
      '## Context pack, from the pull request description',
      '## Acceptance criteria of issue #1\n\n1. First.\n2. Second.',
      '## Rulings so far\n\nNone.',
      '## Changed files\n\n- app/page.tsx',
      '## Proof manifest: proof/1/manifest.json\n\nThere is no proof manifest at this path',
      '### Screenshots\n\nNone attached.',
      '## Diff',
      '### app/globals.css',
      '### app/page.tsx',
    ];
    const positions = order.map((part) => prompt.indexOf(part));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  test('says so when the description has no Context pack section', () => {
    const prompt = renderPack(blocks({ pullRequest: { ...pullRequest, body: 'Closes #1' } }));
    expect(prompt).toContain('The pull request description has no Context pack section.');
  });

  test('lists what the proof holds: manifest, text evidence, screenshots and problems', () => {
    const prompt = renderPack(
      blocks({
        proof: {
          manifestPath: 'proof/1/manifest.json',
          manifestText: '{"issue":1}',
          texts: [
            { path: 'proof/1/a.txt', text: 'Article summaries\n' },
            {
              path: 'proof/1/b.txt',
              problem: 'The manifest names this file, but it is not in the checkout.',
            },
          ],
          images: [{ path: 'proof/1/a.png', file: '/checkout/proof/1/a.png' }],
          problems: ['The screenshot proof/1/c.png has no text version.'],
        },
      }),
    );
    expect(prompt).toContain('```json\n{"issue":1}\n```');
    expect(prompt).toContain('### Text evidence: proof/1/a.txt\n\n```\nArticle summaries\n```');
    expect(prompt).toContain('### Text evidence: proof/1/b.txt\n\nThe manifest names this file');
    expect(prompt).toContain('Attached to this prompt as images, in this order:\n1. proof/1/a.png');
    expect(prompt).toContain('The screenshot proof/1/c.png has no text version.');
  });
});

describe('fitPack', () => {
  test('sends everything in the prompt when it fits', () => {
    const { prompt, files } = fitPack(blocks());
    expect(files).toEqual([]);
    expect(prompt).toBe(renderPack(blocks()));
  });

  test('moves the largest diffs out first, and only as many as needed', () => {
    const all = blocks();
    const whole = Buffer.byteLength(renderPack(all));
    const { prompt, files } = fitPack(all, whole - 1);
    expect(files).toHaveLength(1);
    expect(files[0]).toEqual({
      path: '.review-pack/diff-0003.diff',
      content: parseDiff(text.appDiff)[2].text, // app/page.test.tsx, the largest
    });
    expect(prompt).toContain(
      'It is in the checkout at `.review-pack/diff-0003.diff`: read it there.',
    );
    expect(prompt).toContain('### app/page.test.tsx');
    expect(prompt).toContain('+body {'); // the smaller diffs are still carried
    expect(Buffer.byteLength(prompt)).toBeLessThan(whole);
  });

  test('points at a large text evidence file in the checkout instead of carrying it', () => {
    const all = blocks({
      proof: {
        manifestPath: 'proof/1/manifest.json',
        manifestText: '{}',
        texts: [{ path: 'proof/1/log.txt', text: 'x'.repeat(5000) }],
        images: [],
        problems: [],
      },
    });
    const { prompt, files } = fitPack(all, Buffer.byteLength(renderPack(all)) - 1);
    expect(files).toEqual([]);
    expect(prompt).toContain('Too large to carry here (5000 bytes). Read `proof/1/log.txt`');
  });

  test('never drops the instructions, the criteria or the changed-file list: it throws instead', () => {
    expect(() => fitPack(blocks(), 500)).toThrow(/does not fit/);
  });

  test('does not change the blocks it was given', () => {
    const all = blocks();
    const before = renderPack(all);
    fitPack(all, Buffer.byteLength(before) - 1);
    expect(renderPack(all)).toBe(before);
  });
});
