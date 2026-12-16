import { describe, expect, test } from 'vitest';
import { gateFilesIn, isGateFile } from './gate-files.mjs';

describe('isGateFile', () => {
  test.each([
    ['.github/workflows/ci.yml', 'the CI workflow'],
    ['.github/workflows/nested/other.yaml', 'any workflow, at any depth'],
    ['scripts/ci/secret-scan.sh', 'the secret scan the CI workflow runs'],
    ['scripts/ci/junit-summary.mjs', 'a script the CI workflow runs'],
    ['review/run.mjs', 'the review script'],
    ['review/lib/decide.mjs', 'a module of the review script'],
    ['review/lib/decide.test.mjs', 'a test of the review script'],
    ['review/instructions.md', "the reviewer's instructions"],
    ['review/verdict.schema.json', 'the verdict schema'],
    ['.github/rulesets/main-gate.json', 'the ruleset definition'],
    ['./review/run.mjs', 'a path written with a leading ./'],
  ])('%s is a gate file (%s)', (path) => {
    expect(isGateFile(path)).toBe(true);
  });

  test.each([
    ['app/page.tsx'],
    ['.github/pull_request_template.md'],
    ['docs/review/notes.md'],
    ['reviews/run.mjs'],
    ['review.md'],
    ['scripts/prove/capture.mjs'],
    ['scripts/check-agents-md.mjs'],
    ['scripts/cil/x.sh'],
    ['proof/1/manifest.json'],
    ['.github/workflows'],
  ])('%s is not a gate file', (path) => {
    expect(isGateFile(path)).toBe(false);
  });
});

describe('gateFilesIn', () => {
  test('lists each gate file once, sorted, and nothing else', () => {
    const paths = ['review/run.mjs', 'app/page.tsx', '.github/workflows/ci.yml', 'review/run.mjs'];
    expect(gateFilesIn(paths)).toEqual(['.github/workflows/ci.yml', 'review/run.mjs']);
  });

  test('is empty for a pull request that touches no gate file', () => {
    expect(gateFilesIn(['app/page.tsx', 'README.md'])).toEqual([]);
  });
});
