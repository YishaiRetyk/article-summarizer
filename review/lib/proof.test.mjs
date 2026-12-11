import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { text } from './fixtures.mjs';
import { createHash } from 'node:crypto';
import { measureInside, readInside, readProof } from './proof.mjs';

let outside;
let checkout;
const put = (path, content) => {
  mkdirSync(dirname(join(checkout, path)), { recursive: true });
  writeFileSync(join(checkout, path), content);
};
const manifest = (evidence) =>
  JSON.stringify({ issue: 1, entries: [{ criterion: 1, shows: 'x', evidence }] });

beforeEach(() => {
  outside = mkdtempSync(join(tmpdir(), 'proof-test-'));
  checkout = join(outside, 'checkout');
  mkdirSync(checkout);
  writeFileSync(join(outside, 'secret.txt'), 'not part of the pull request');
});
afterEach(() => {
  rmSync(outside, { recursive: true, force: true });
});

describe('readInside', () => {
  test('reads a file of the checkout, and nothing outside it', () => {
    put('docs/spec.md', '## 1. One\n');
    symlinkSync(join(outside, 'secret.txt'), join(checkout, 'docs', 'link.md'));
    expect(readInside(checkout, 'docs/spec.md')).toBe('## 1. One\n');
    expect(readInside(checkout, 'docs/missing.md')).toBeNull();
    expect(readInside(checkout, 'docs/link.md')).toBeNull();
    expect(readInside(checkout, '../secret.txt')).toBeNull();
  });
});

describe('measureInside', () => {
  test('gives the size and the SHA-256 of a file of the checkout, and nothing for one outside it', () => {
    const bytes = Buffer.from('774f463200010000', 'hex');
    put('app/fonts/heebo.woff2', bytes);
    expect(measureInside(checkout, 'app/fonts/heebo.woff2')).toEqual({
      bytes: 8,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    expect(measureInside(checkout, 'app/fonts/gone.woff2')).toBeNull();
    expect(measureInside(checkout, '../secret.txt')).toBeNull();
  });
});

describe('readProof', () => {
  test('reads the recorded manifest, its text evidence and its screenshots', () => {
    put('proof/1/manifest.json', text.manifest);
    put('proof/1/ci-run.txt', 'green\n');
    put('proof/1/page-chrome.png', 'png');
    put('proof/1/page-chrome.txt', 'Article summaries\n');
    put('proof/1/page-firefox.png', 'png');
    put('proof/1/page-firefox.txt', 'Article summaries\n');
    const proof = readProof(checkout, 1);
    expect(proof.manifestPath).toBe('proof/1/manifest.json');
    expect(proof.manifestText).toBe(text.manifest);
    expect(proof.texts).toEqual([
      { path: 'proof/1/ci-run.txt', text: 'green\n' },
      { path: 'proof/1/page-chrome.txt', text: 'Article summaries\n' },
      { path: 'proof/1/page-firefox.txt', text: 'Article summaries\n' },
    ]);
    expect(proof.images.map((image) => image.path)).toEqual([
      'proof/1/page-chrome.png',
      'proof/1/page-firefox.png',
    ]);
    expect(proof.problems).toEqual([]);
    expect(proof.commit).toBe(JSON.parse(text.manifest).commit);
    expect(proof.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  test('takes the commit from the manifest only when it is a commit id', () => {
    for (const commit of ['--output=x', 'HEAD', 'main; rm -rf .', 12345678, null, 'E32226E']) {
      put('proof/1/manifest.json', JSON.stringify({ commit, entries: [] }));
      expect(readProof(checkout, 1).commit).toBeNull();
    }
    put('proof/1/manifest.json', JSON.stringify({ commit: 'e32226e', entries: [] }));
    expect(readProof(checkout, 1).commit).toBe('e32226e');
  });

  test('reports no manifest when the issue has no proof directory', () => {
    expect(readProof(checkout, 1)).toEqual({
      manifestPath: 'proof/1/manifest.json',
      manifestText: null,
      commit: null,
      texts: [],
      images: [],
      problems: [],
    });
  });

  test('reads nothing when there is no issue to look under', () => {
    put('proof/1/manifest.json', text.manifest);
    expect(readProof(checkout, undefined)).toMatchObject({
      manifestPath: null,
      manifestText: null,
      texts: [],
      images: [],
    });
  });

  test('hands over a manifest that is not JSON as it is, and reads no evidence', () => {
    put('proof/1/manifest.json', '{ not json');
    const proof = readProof(checkout, 1);
    expect(proof.manifestText).toBe('{ not json');
    expect(proof.problems).toEqual([
      'The manifest is not valid JSON, so no evidence file was read.',
    ]);
  });

  test('reports evidence files that the manifest names but the checkout lacks', () => {
    put(
      'proof/1/manifest.json',
      manifest([
        { kind: 'text', path: 'proof/1/missing.txt' },
        { kind: 'screenshot', path: 'proof/1/missing.png', text_path: 'proof/1/missing-too.txt' },
      ]),
    );
    const proof = readProof(checkout, 1);
    expect(proof.images).toEqual([]);
    expect(proof.texts.map((entry) => entry.problem)).toEqual([
      'The manifest names this file, but it is not in the checkout.',
      'The manifest names this file, but it is not in the checkout.',
    ]);
    expect(proof.problems).toEqual([
      'The manifest names the screenshot proof/1/missing.png, but no such image is in the checkout.',
    ]);
  });

  test('F5: a text evidence file larger than a whole pack is marked as too large, not as a problem', () => {
    put('proof/1/manifest.json', manifest([{ kind: 'text', path: 'proof/1/huge.txt' }]));
    put('proof/1/huge.txt', 'x'.repeat(1_600_000));
    expect(readProof(checkout, 1).texts).toEqual([
      { path: 'proof/1/huge.txt', tooLarge: 1_600_000 },
    ]);
  });

  test('one of 1.1 MB is read: whether it fits is for the pack to say', () => {
    put('proof/1/manifest.json', manifest([{ kind: 'text', path: 'proof/1/large.txt' }]));
    put('proof/1/large.txt', 'x'.repeat(1_100_000));
    expect(readProof(checkout, 1).texts[0].text).toHaveLength(1_100_000);
  });

  test('reports a screenshot that has no text version', () => {
    put('proof/1/manifest.json', manifest([{ kind: 'screenshot', path: 'proof/1/a.png' }]));
    put('proof/1/a.png', 'png');
    const proof = readProof(checkout, 1);
    expect(proof.images).toHaveLength(1);
    expect(proof.problems).toEqual(['The screenshot proof/1/a.png has no text version.']);
  });

  test('never reads a file outside the checkout: not by .., not by an absolute path, not through a link', () => {
    symlinkSync(join(outside, 'secret.txt'), join(checkout, 'link.txt'));
    put(
      'proof/1/manifest.json',
      manifest([
        { kind: 'text', path: '../secret.txt' },
        { kind: 'text', path: join(outside, 'secret.txt') },
        { kind: 'text', path: 'link.txt' },
        { kind: 'screenshot', path: '../secret.txt', text_path: 'proof/1/../../../secret.txt' },
      ]),
    );
    const proof = readProof(checkout, 1);
    expect(JSON.stringify(proof)).not.toContain('not part of the pull request');
    expect(proof.images).toEqual([]);
    expect(proof.texts.every((entry) => entry.problem !== undefined)).toBe(true);
    expect(proof.texts).toHaveLength(4);
  });

  test('does not attach a file that is not an image as a screenshot', () => {
    put(
      'proof/1/manifest.json',
      manifest([{ kind: 'screenshot', path: 'README.md', text_path: 'README.md' }]),
    );
    put('README.md', 'readme');
    const proof = readProof(checkout, 1);
    expect(proof.images).toEqual([]);
    expect(proof.texts).toEqual([{ path: 'README.md', text: 'readme' }]);
  });

  test('reads a file once however often the manifest names it', () => {
    put(
      'proof/1/manifest.json',
      JSON.stringify({
        entries: [
          { criterion: 1, evidence: [{ kind: 'text', path: 'proof/1/run.txt' }] },
          { criterion: 2, evidence: [{ kind: 'query', path: 'proof/1/run.txt' }] },
        ],
      }),
    );
    put('proof/1/run.txt', 'green');
    expect(readProof(checkout, 1).texts).toEqual([{ path: 'proof/1/run.txt', text: 'green' }]);
  });

  test('survives a manifest of the wrong shape', () => {
    put('proof/1/manifest.json', '{"entries":[null,{"evidence":"none"},{"evidence":[null,{}]}]}');
    expect(() => readProof(checkout, 1)).not.toThrow();
  });
});
