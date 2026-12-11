import { describe, expect, test } from 'vitest';
import { parseCriteria } from './criteria.mjs';
import {
  changesDuringReview,
  decideStatus,
  findProofProblems,
  vercelDeploymentId,
  vercelState,
} from './decide.mjs';
import { text } from './fixtures.mjs';
import { REPO, passingVerdict, recorded } from './fixtures.mjs';
import { normalisePullRequest } from './github.mjs';

// Every input is a recorded one; each test changes exactly one thing in it.
function inputs(change = () => {}) {
  const pullRequest = normalisePullRequest(recorded.pullRequest(), REPO);
  const all = {
    verdict: passingVerdict(),
    criterionNumbers: parseCriteria(pullRequest.closingIssues[0].body).map(({ number }) => number),
    pullRequest,
    statuses: recorded.statuses(),
    deployment: recorded.inspectPreview(),
    changedFiles: ['app/layout.tsx', 'app/page.tsx'],
    notShown: [],
    missingSpecSections: [],
    contextPackProblems: [],
    proofProblems: [],
    changedDuringReview: [],
  };
  change(all);
  return all;
}
const decide = (change) => decideStatus(inputs(change));

describe('decideStatus: the one passing case', () => {
  test('passes when every condition holds', () => {
    expect(decide()).toEqual({
      state: 'success',
      description: 'Verdict pass: all 10 criteria met, evidence accepted.',
    });
  });

  test('passes with a non-blocking finding', () => {
    const decision = decide(({ verdict }) => {
      verdict.findings.push({ ...recorded.verdict().findings[0], severity: 'non-blocking' });
    });
    expect(decision.state).toBe('success');
  });
});

describe('decideStatus: the verdict is `pass`', () => {
  test('fails when the recorded verdict, a fail, is given as it is', () => {
    const decision = decide((all) => {
      all.verdict = recorded.verdict();
    });
    expect(decision.state).toBe('failure');
    expect(decision.description).toContain('Verdict: fail.');
  });

  test('fails when only the verdict word is fail', () => {
    const decision = decide(({ verdict }) => {
      verdict.verdict = 'fail';
    });
    expect(decision).toEqual({ state: 'failure', description: 'Verdict: fail.' });
  });

  test.each([[null], [undefined], ['pass'], [[]], [{}]])('fails closed on %j', (verdict) => {
    const decision = decide((all) => {
      all.verdict = verdict;
    });
    expect(decision.state).toBe('failure');
  });
});

describe('decideStatus: no finding is blocking', () => {
  test('fails on a blocking finding, even under a verdict of pass', () => {
    const decision = decide(({ verdict }) => {
      verdict.findings.push({ ...recorded.verdict().findings[0], severity: 'blocking' });
    });
    expect(decision).toEqual({ state: 'failure', description: '1 blocking finding.' });
  });

  test('counts a finding with an unknown severity as blocking', () => {
    const decision = decide(({ verdict }) => {
      verdict.findings.push({ ...recorded.verdict().findings[0], severity: 'minor' });
    });
    expect(decision.state).toBe('failure');
  });

  test('fails when the findings are not a list', () => {
    const decision = decide(({ verdict }) => {
      delete verdict.findings;
    });
    expect(decision.state).toBe('failure');
  });
});

describe("decideStatus: exactly the issue's criteria, each met with its evidence accepted", () => {
  test('fails when a criterion of the issue is missing from the verdict', () => {
    const decision = decide(({ verdict }) => {
      verdict.criteria = verdict.criteria.filter((criterion) => criterion.number !== 7);
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'Criteria missing from the verdict: 7.',
    });
  });

  test('fails when the verdict marks a criterion the issue does not have', () => {
    const decision = decide(({ verdict }) => {
      verdict.criteria.push({ number: 11, met: true, evidence_accepted: true, note: '' });
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'Criteria that are not in the issue: 11.',
    });
  });

  test('fails when a criterion is marked twice', () => {
    const decision = decide(({ verdict }) => {
      verdict.criteria.push({ ...verdict.criteria[2] });
    });
    expect(decision).toEqual({ state: 'failure', description: 'Criteria marked twice: 3.' });
  });

  test('fails when a criterion is not met', () => {
    const decision = decide(({ verdict }) => {
      verdict.criteria[4].met = false;
    });
    expect(decision).toEqual({ state: 'failure', description: 'Criteria not met: 5.' });
  });

  test('fails when the evidence of a criterion is not accepted', () => {
    const decision = decide(({ verdict }) => {
      verdict.criteria[9].evidence_accepted = false;
    });
    expect(decision).toEqual({ state: 'failure', description: 'Evidence not accepted for: 10.' });
  });

  test('fails when `met` is not the boolean true', () => {
    const decision = decide(({ verdict }) => {
      verdict.criteria[0].met = 'true';
    });
    expect(decision.state).toBe('failure');
  });

  test('fails when the verdict has no criteria, or the issue has none to mark', () => {
    expect(
      decide(({ verdict }) => {
        verdict.criteria = [];
      }).state,
    ).toBe('failure');
    expect(
      decide((all) => {
        all.criterionNumbers = [];
        all.verdict.criteria = [];
      }).state,
    ).toBe('failure');
  });
});

describe('decideStatus: the pull request comes from the repo itself', () => {
  test('fails for a pull request from a fork', () => {
    const decision = decide(({ pullRequest }) => {
      pullRequest.isCrossRepository = true;
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'The pull request does not come from the repo itself.',
    });
  });

  test('fails when it is not known where the pull request comes from', () => {
    const decision = decide(({ pullRequest }) => {
      delete pullRequest.isCrossRepository;
    });
    expect(decision.state).toBe('failure');
  });
});

describe('decideStatus: the pull request closes exactly one issue', () => {
  test('fails when it closes none', () => {
    const decision = decide(({ pullRequest }) => {
      pullRequest.closingIssues = [];
      pullRequest.closingIssuesTotal = 0;
    });
    expect(decision.state).toBe('failure');
    expect(decision.description).toContain('The pull request closes 0 issues, not exactly one.');
  });

  test('fails when it closes two', () => {
    const decision = decide(({ pullRequest }) => {
      pullRequest.closingIssues.push({ ...pullRequest.closingIssues[0], number: 3 });
      pullRequest.closingIssuesTotal = 2;
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'The pull request closes 2 issues, not exactly one.',
    });
  });

  test('fails when the one issue belongs to another repository', () => {
    const response = recorded.pullRequest();
    const issue = response.data.repository.pullRequest.closingIssuesReferences.nodes[0];
    issue.repository.nameWithOwner = 'someone-else/article-summarizer';
    const decision = decide((all) => {
      all.pullRequest = normalisePullRequest(response, REPO);
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'The issue the pull request closes belongs to another repository.',
    });
  });
});

describe('decideStatus: the Vercel preview for the commit built', () => {
  const LATER = '2026-12-11T16:00:00Z';

  test('the recorded statuses are the two Vercel posted, and the newer one, a success, decides', () => {
    const statuses = recorded.statuses();
    expect(statuses.map(({ context, creator, state }) => [context, creator, state])).toEqual([
      ['Vercel', 'vercel[bot]', 'success'],
      ['Vercel', 'vercel[bot]', 'pending'],
    ]);
    expect(vercelState(statuses)).toBe('success');
    expect(vercelState([...statuses].reverse())).toBe('success');
  });

  test.each([
    ['pending', 'The Vercel preview build for this commit has not finished.'],
    ['failure', 'The Vercel preview build for this commit failed.'],
    ['error', 'The Vercel preview build for this commit failed.'],
  ])('fails when the newest Vercel status is %s', (state, description) => {
    const decision = decide(({ statuses }) => {
      statuses[0].state = state;
    });
    expect(decision).toEqual({ state: 'failure', description });
  });

  test('fails when a newer status from Vercel says the build failed', () => {
    const decision = decide(({ statuses }) => {
      statuses.push({ ...statuses[0], state: 'failure', created_at: LATER });
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'The Vercel preview build for this commit failed.',
    });
  });

  test('fails when the commit has no status at all', () => {
    const decision = decide((all) => {
      all.statuses = [];
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'This commit has no Vercel status, so its preview build is not known.',
    });
  });

  test('does not read a success that someone other than Vercel posted under its name', () => {
    const decision = decide(({ statuses }) => {
      statuses[0].state = 'failure';
      statuses.push({ ...statuses[0], state: 'success', creator: 'someone', created_at: LATER });
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'The Vercel preview build for this commit failed.',
    });
  });

  test('fails when the only success under the name Vercel is not from Vercel', () => {
    const decision = decide((all) => {
      all.statuses = [{ ...all.statuses[0], creator: 'someone' }];
    });
    expect(decision.description).toBe(
      'This commit has no Vercel status, so its preview build is not known.',
    );
  });

  test('fails when the only successful status belongs to something else', () => {
    const decision = decide((all) => {
      all.statuses = [{ ...all.statuses[0], context: 'ci/other' }];
    });
    expect(decision.state).toBe('failure');
  });

  test('fails when the successful status is that of another Vercel project', () => {
    const byContext = decide((all) => {
      all.statuses = [{ ...all.statuses[0], context: 'Vercel – another-project' }];
    });
    const byLink = decide((all) => {
      const target_url = 'https://vercel.com/someone-else/article-summarizer/B5eLLtb6';
      all.statuses = [{ ...all.statuses[0], target_url }];
    });
    for (const decision of [byContext, byLink]) {
      expect(decision).toEqual({
        state: 'failure',
        description: 'This commit has no Vercel status, so its preview build is not known.',
      });
    }
  });
});

describe('decideStatus: the Vercel build is a preview (F2)', () => {
  test('the recorded statuses link to the recorded preview deployment', () => {
    expect(vercelDeploymentId(recorded.statuses())).toBe('TRoevtMFRGBBqdu7H7ix9Xo9sT7P');
    expect(recorded.inspectPreview()).toMatchObject({
      id: 'dpl_TRoevtMFRGBBqdu7H7ix9Xo9sT7P',
      name: 'article-summarizer',
      target: 'preview',
      readyState: 'READY',
    });
  });

  test('F2: a commit with a successful production build and no preview does not pass', () => {
    // Commit e32226e of this branch: Vercel built it as production, and its statuses are those
    // of a preview in everything a status holds.
    const statuses = recorded.statusesProduction();
    expect(vercelState(statuses)).toBe('success');
    expect(recorded.inspectProduction().target).toBe('production');
    const decision = decide((all) => {
      all.statuses = statuses;
      all.deployment = recorded.inspectProduction();
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'The Vercel build for this commit is a production deployment, not a preview.',
    });
  });

  test('fails closed when the deployment could not be read', () => {
    for (const deployment of [null, undefined, {}, 'preview']) {
      const decision = decide((all) => {
        all.deployment = deployment;
      });
      expect(decision).toEqual({
        state: 'failure',
        description:
          'The deployment that the Vercel status links to could not be read, so it is not known to be a preview.',
      });
    }
  });

  test('fails when the deployment read is not the one the status links to', () => {
    const decision = decide((all) => {
      all.deployment = { ...recorded.inspectPreview(), id: 'dpl_anotherDeployment' };
    });
    expect(decision.state).toBe('failure');
    expect(decision.description).toMatch(/could not be read/);
  });

  test('fails when the deployment belongs to another project, or is not ready', () => {
    const other = decide((all) => {
      all.deployment = { ...recorded.inspectPreview(), name: 'another-project' };
    });
    const building = decide((all) => {
      all.deployment = { ...recorded.inspectPreview(), readyState: 'ERROR' };
    });
    expect(other.state).toBe('failure');
    expect(building.state).toBe('failure');
  });

  test('a deployment with no target is not known to be a preview', () => {
    const decision = decide((all) => {
      all.deployment = { ...recorded.inspectPreview(), target: null };
    });
    expect(decision.state).toBe('failure');
  });
});

describe('decideStatus: the description has its context pack (F6)', () => {
  test('fails with what is missing', () => {
    const decision = decide((all) => {
      all.contextPackProblems = ['The pull request description has no Context pack section.'];
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'The pull request description has no Context pack section.',
    });
  });

  test('fails when it is not known', () => {
    const decision = decide((all) => {
      delete all.contextPackProblems;
    });
    expect(decision.state).toBe('failure');
  });
});

describe('decideStatus: the proof manifest covers every criterion (F4 of round 2)', () => {
  const numbers = [1, 2, 3];
  const covering = (criteria) => ({
    manifestPath: 'proof/1/manifest.json',
    manifestText: JSON.stringify({
      entries: criteria.map((criterion) => ({
        criterion,
        shows: 'x',
        evidence: [{ kind: 'text', path: 'proof/1/a.txt' }],
      })),
    }),
  });

  test('no problem when the manifest has an entry for each criterion', () => {
    expect(
      findProofProblems({ proof: covering([1, 2, 3]), criterionNumbers: numbers, proofAsked: 'x' }),
    ).toEqual([]);
  });

  test('the recorded manifest covers the ten criteria of the recorded issue', () => {
    const proof = { manifestPath: 'proof/1/manifest.json', manifestText: text.manifest };
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(findProofProblems({ proof, criterionNumbers: all, proofAsked: 'x' })).toEqual([]);
  });

  test('names the criteria that have no entry', () => {
    expect(
      findProofProblems({ proof: covering([1]), criterionNumbers: numbers, proofAsked: 'x' }),
    ).toEqual(['The proof manifest has no entry for criteria: 2, 3.']);
  });

  test('an entry that names no evidence is not an entry', () => {
    const proof = covering([1, 2, 3]);
    const manifest = JSON.parse(proof.manifestText);
    manifest.entries[1].evidence = [];
    proof.manifestText = JSON.stringify(manifest);
    expect(findProofProblems({ proof, criterionNumbers: numbers, proofAsked: 'x' })).toEqual([
      'The proof manifest has no entry for criteria: 2.',
    ]);
  });

  test('says so when there is no manifest, or it cannot be read', () => {
    const none = { manifestPath: 'proof/1/manifest.json', manifestText: null };
    const broken = { manifestPath: 'proof/1/manifest.json', manifestText: '{ not json' };
    expect(findProofProblems({ proof: none, criterionNumbers: numbers, proofAsked: 'x' })).toEqual([
      'There is no proof manifest at proof/1/manifest.json.',
    ]);
    expect(
      findProofProblems({ proof: broken, criterionNumbers: numbers, proofAsked: 'x' }),
    ).toEqual(['The proof manifest has no entry for criteria: 1, 2, 3.']);
  });

  test('F5: says so when the linked issue has no Proof section', () => {
    expect(
      findProofProblems({
        proof: covering([1, 2, 3]),
        criterionNumbers: numbers,
        proofAsked: null,
      }),
    ).toEqual(['The linked issue has no Proof section.']);
  });

  test('a problem with the proof fails the status, and an unknown one too', () => {
    const missing = decide((all) => {
      all.proofProblems = ['The proof manifest has no entry for criteria: 2, 3.'];
    });
    const unknown = decide((all) => {
      delete all.proofProblems;
    });
    expect(missing).toEqual({
      state: 'failure',
      description: 'The proof manifest has no entry for criteria: 2, 3.',
    });
    expect(unknown.state).toBe('failure');
  });
});

describe('decideStatus: the pull request did not change while it was reviewed (F3)', () => {
  const reviewed = {
    headSha: 'a'.repeat(40),
    body: 'The description.',
    closes: { total: 1, issues: [[1, true]] },
    criteria: [{ number: 1, text: 'One.' }],
  };

  test('nothing changed', () => {
    expect(changesDuringReview(reviewed, structuredClone(reviewed))).toEqual([]);
  });

  test('the closing link was removed', () => {
    const now = { ...reviewed, closes: { total: 0, issues: [] }, criteria: [] };
    expect(changesDuringReview(reviewed, now)).toEqual([
      'The issue the pull request closes changed during the review.',
    ]);
  });

  test('the criteria were edited', () => {
    const now = { ...reviewed, criteria: [{ number: 1, text: 'One, edited.' }] };
    expect(changesDuringReview(reviewed, now)).toEqual([
      'The criteria of the linked issue changed during the review.',
    ]);
  });

  test('F6 of round 2: the description was edited', () => {
    const now = { ...reviewed, body: 'The description, with one more spec section.' };
    expect(changesDuringReview(reviewed, now)).toEqual([
      'The description of the pull request changed during the review.',
    ]);
  });

  test('the head moved', () => {
    const now = { ...reviewed, headSha: 'b'.repeat(40) };
    expect(changesDuringReview(reviewed, now)).toEqual([
      'The head of the pull request moved during the review.',
    ]);
  });

  test('a change fails the status, and an unknown one too', () => {
    const changed = decide((all) => {
      all.changedDuringReview = ['The head of the pull request moved during the review.'];
    });
    const unknown = decide((all) => {
      delete all.changedDuringReview;
    });
    expect(changed).toEqual({
      state: 'failure',
      description: 'The head of the pull request moved during the review.',
    });
    expect(unknown.state).toBe('failure');
  });
});

describe('decideStatus: no changed file is a gate file', () => {
  test('fails for a gate file under a passing verdict, and says the human merges it', () => {
    const decision = decide((all) => {
      all.changedFiles = ['app/page.tsx', 'review/instructions.md', '.github/workflows/ci.yml'];
    });
    expect(decision).toEqual({
      state: 'failure',
      description:
        'It changes 2 gate files, so the human merges it by hand. The verdict itself is a pass.',
    });
  });

  test('names the gate files first when the verdict fails too', () => {
    const decision = decide((all) => {
      all.changedFiles = ['.github/rulesets/main-gate.json'];
      all.verdict.verdict = 'fail';
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'It changes 1 gate file, so the human merges it by hand. Verdict: fail.',
    });
  });

  test('fails when the changed files are not known', () => {
    const decision = decide((all) => {
      all.changedFiles = undefined;
    });
    expect(decision.state).toBe('failure');
  });
});

describe('decideStatus: nothing was left out of the review pack', () => {
  test('fails when a file was left out, under a passing verdict', () => {
    const decision = decide((all) => {
      all.notShown = ['app/big.ts', 'app/blob.bin'];
    });
    expect(decision).toEqual({
      state: 'failure',
      description: '2 files left out of the review pack.',
    });
  });

  test('fails when it is not known what the reviewer was shown', () => {
    const decision = decide((all) => {
      delete all.notShown;
    });
    expect(decision.state).toBe('failure');
  });
});

describe('decideStatus: every spec section the context pack names exists', () => {
  test('fails when a named section does not exist, and says which', () => {
    const decision = decide((all) => {
      all.missingSpecSections = ['27', '13.9'];
    });
    expect(decision).toEqual({
      state: 'failure',
      description: 'The context pack names spec sections that do not exist: 27, 13.9.',
    });
  });

  test('fails when it is not known whether they exist', () => {
    const decision = decide((all) => {
      delete all.missingSpecSections;
    });
    expect(decision.state).toBe('failure');
  });
});

describe('decideStatus: the description', () => {
  test('never exceeds the 140 characters GitHub allows', () => {
    const decision = decide((all) => {
      all.verdict = recorded.verdict();
      all.verdict.criteria = [];
      all.pullRequest.isCrossRepository = true;
      all.statuses = [];
      all.changedFiles = ['review/run.mjs'];
    });
    expect(decision.state).toBe('failure');
    expect(decision.description.length).toBeLessThanOrEqual(140);
    expect(decision.description).toMatch(/^It changes 1 gate file/);
  });
});
