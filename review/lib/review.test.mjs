// The whole run of the review script, against recorded inputs. Only `exec` is replaced: it
// answers each `gh`, `git` and `codex` command from the fixtures and records what was posted.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { REPO, passingVerdict, recorded, text } from './fixtures.mjs';
import { EXIT, review } from './review.mjs';

const SHA = recorded.pullRequest().data.repository.pullRequest.headRefOid;
const root = fileURLToPath(new URL('../..', import.meta.url));
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

const scratch = [];
afterEach(() => {
  for (const directory of scratch.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function world(change = () => {}) {
  const state = {
    pullRequestResponses: [recorded.pullRequest()],
    files: text.files,
    diff: text.appDiff,
    comments: text.comments,
    statusResponses: [JSON.parse(text.statuses)],
    verdictRaw: JSON.stringify(passingVerdict(), null, 2),
    main: {}, // files of origin/main, by path
    scriptDiffersFromMain: false,
    proofCommitInHistory: true,
    changedSinceProof: ['proof/1/manifest.json', 'proof/1/page-chrome.png'],
    checkoutFiles: {
      'proof/1/manifest.json': text.manifest,
      'proof/1/ci-run.txt': 'ci: all steps passed\n',
      'proof/1/page-chrome.png': PNG,
      'proof/1/page-chrome.txt': 'Article summaries\n',
      'proof/1/page-firefox.png': PNG,
      'proof/1/page-firefox.txt': 'Article summaries\n',
    },
    fail: () => false, // (command line) => true to make that command fail
    calls: [],
    statuses: [], // every status posted, in order
    comments_posted: [],
    codex: [],
    worktrees: [],
    events: [], // the order of what was posted and run
    out: [],
    err: [],
    sleeps: 0,
  };
  change(state);

  const next = (list) => (list.length > 1 ? list.shift() : list[0]);
  const exec = (command, args, options = {}) => {
    const line = [command, ...args].join(' ');
    state.calls.push({ command, args, options, line });
    if (state.fail(line)) throw new Error(`${command} failed`);

    if (line.startsWith('gh repo view')) return `${REPO}\n`;
    if (line.startsWith('gh api graphql')) return JSON.stringify(next(state.pullRequestResponses));
    if (line.includes(`repos/${REPO}/pulls/2/files`)) return state.files;
    if (line.startsWith('gh pr diff 2')) return state.diff;
    if (line.includes(`repos/${REPO}/commits/${SHA}/status`)) {
      return JSON.stringify(next(state.statusResponses));
    }
    if (args.includes('POST') && line.includes(`repos/${REPO}/statuses/`)) {
      const fields = Object.fromEntries(
        args.filter((arg) => /^[a-z_]+=/.test(arg)).map((arg) => arg.split(/=(.*)/s).slice(0, 2)),
      );
      const sha = args
        .find((arg) => arg.includes('/statuses/'))
        .split('/')
        .at(-1);
      state.statuses.push({ sha, ...fields });
      state.events.push(`status:${fields.state}`);
      return '{}';
    }
    if (args.includes('POST') && line.includes(`repos/${REPO}/issues/2/comments`)) {
      state.comments_posted.push(JSON.parse(options.input).body);
      state.events.push('comment');
      return JSON.stringify({ html_url: `https://github.com/${REPO}/pull/2#issuecomment-2001` });
    }
    if (line.includes(`repos/${REPO}/issues/2/comments`)) return state.comments;

    if (line.startsWith('git fetch')) return '';
    if (line.startsWith('git show origin/main:')) {
      const path = args[1].slice('origin/main:'.length);
      if (!(path in state.main)) throw new Error('not on main');
      return state.main[path];
    }
    if (line.startsWith('git diff --quiet origin/main -- review')) {
      if (state.scriptDiffersFromMain) throw new Error('differs');
      return '';
    }
    if (line.startsWith('git worktree add')) {
      const directory = args.at(-2);
      state.worktrees.push({ directory, sha: args.at(-1), detached: args.includes('--detach') });
      for (const [path, content] of Object.entries(state.checkoutFiles)) {
        mkdirSync(dirname(join(directory, path)), { recursive: true });
        writeFileSync(join(directory, path), content);
      }
      return '';
    }
    if (line.includes('rev-parse HEAD')) return `${SHA}\n`;
    if (line.includes('merge-base --is-ancestor')) {
      if (!state.proofCommitInHistory) throw new Error('not an ancestor');
      return '';
    }
    if (line.includes('diff --name-only')) return `${state.changedSinceProof.join('\n')}\n`;
    if (line.startsWith('git worktree remove')) {
      rmSync(args.at(-1), { recursive: true, force: true });
      state.events.push('worktree removed');
      return '';
    }

    if (command === 'codex') {
      const value = (flag) => args[args.indexOf(flag) + 1];
      const run = {
        args,
        options,
        prompt: args.at(-1),
        directory: value('-C'),
        schema: readFileSync(value('--output-schema'), 'utf8'),
        images: args.flatMap((arg, index) => (arg === '-i' ? [args[index + 1]] : [])),
        directoryExisted: existsSync(value('-C')),
      };
      state.codex.push(run);
      state.events.push('reviewer');
      if (state.verdictRaw !== null) writeFileSync(value('-o'), state.verdictRaw);
      return '';
    }
    throw new Error(`The test world has no answer for: ${line}`);
  };

  const run = (options = {}) =>
    review({
      number: 2,
      bootstrap: true,
      env: {},
      exec,
      root,
      log: (line) => state.out.push(line),
      warn: (line) => state.err.push(line),
      sleep: async () => {
        state.sleeps += 1;
      },
      ...options,
    });
  return { state, run };
}

function termsFile(content) {
  const directory = mkdtempSync(join(tmpdir(), 'private-terms-'));
  scratch.push(directory);
  const path = join(directory, 'terms.txt');
  writeFileSync(path, content);
  return path;
}

describe('a pull request that passes (criterion 5)', () => {
  test('runs the reviewer once, read-only, in a checkout of the head, with standard input closed and the user configuration ignored', async () => {
    const { state, run } = world();
    expect(await run()).toBe(EXIT.passed);

    expect(state.codex).toHaveLength(1);
    const [codex] = state.codex;
    expect(codex.args.slice(0, 7)).toEqual([
      'exec',
      '-m',
      'gpt-6.2-sol',
      '-s',
      'read-only',
      '--ephemeral',
      '--ignore-user-config',
    ]);
    // Nothing is sent on standard input, and the real exec closes it then (see exec.test.mjs).
    expect(codex.options.input).toBeUndefined();
    // The directory it runs in is a detached worktree of exactly the head commit.
    expect(state.worktrees).toEqual([{ directory: codex.directory, sha: SHA, detached: true }]);
    expect(codex.directoryExisted).toBe(true);
    expect(JSON.parse(codex.schema)).toEqual(
      JSON.parse(readFileSync(join(root, 'review/verdict.schema.json'), 'utf8')),
    );
  });

  test('posts the verdict unedited, under the fixed first line', async () => {
    const { state, run } = world();
    await run();
    expect(state.comments_posted).toHaveLength(1);
    const [comment] = state.comments_posted;
    expect(comment.split('\n')[0]).toBe(
      `**Verdict** (reviewer: gpt-6.2-sol, run by the orchestrator), round 2, commit ${SHA}`,
    );
    expect(comment).toBe(`${comment.split('\n')[0]}\n\n\`\`\`json\n${state.verdictRaw}\n\`\`\`\n`);
  });

  test('sets cross-model-review on the exact commit reviewed: pending first, success last, after the comment', async () => {
    const { state, run } = world();
    await run();
    expect(state.statuses.every((status) => status.sha === SHA)).toBe(true);
    expect(state.statuses.every((status) => status.context === 'cross-model-review')).toBe(true);
    // The status is the last thing the script does: the checkout is gone before it.
    expect(state.events).toEqual([
      'status:pending',
      'reviewer',
      'worktree removed',
      'comment',
      'status:success',
    ]);
    expect(state.statuses.at(-1)).toEqual({
      sha: SHA,
      state: 'success',
      context: 'cross-model-review',
      description: 'Verdict pass: all 10 criteria met, evidence accepted.',
      target_url: `https://github.com/${REPO}/pull/2#issuecomment-2001`,
    });
  });

  test('removes the temporary worktree', async () => {
    const { state, run } = world();
    await run();
    expect(existsSync(state.codex[0].directory)).toBe(false);
  });

  test('a worktree that cannot be removed is a warning, and changes neither status nor exit code', async () => {
    const { state, run } = world((s) => {
      s.fail = (line) => line.startsWith('git worktree remove');
    });
    expect(await run()).toBe(EXIT.passed);
    expect(state.statuses.at(-1).state).toBe('success');
    expect(state.err.join('\n')).toContain('could not be removed');
  });

  test('sets a failing status for the recorded verdict, which is a fail', async () => {
    const { state, run } = world((s) => {
      s.verdictRaw = text.verdict;
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.comments_posted[0]).toContain(text.verdict);
    expect(state.statuses.at(-1).state).toBe('failure');
    expect(state.statuses.at(-1).description).toContain('Verdict: fail.');
  });
});

describe('the review pack handed to the reviewer', () => {
  test('carries the instructions, the context pack, the criteria, the changed files and the diff', async () => {
    const { state, run } = world();
    await run();
    const { prompt } = state.codex[0];
    expect(prompt).toContain(readFileSync(join(root, 'review/instructions.md'), 'utf8').trim());
    expect(prompt).toContain('**Spec sections that bind this pull request:** 4, 12, 13');
    expect(prompt).not.toContain('**Commands run, with exit codes:**'); // the Handoff is not in it
    expect(prompt).toContain('10. The production URL opens without a login');
    expect(prompt).toContain('- app/page.test.tsx');
    for (const line of text.appDiff.trim().split('\n')) expect(prompt).toContain(line);
  });

  test('carries the proof manifest and its text evidence, and attaches each screenshot', async () => {
    const { state, run } = world();
    await run();
    const { prompt, images, directory } = state.codex[0];
    expect(prompt).toContain('"shows": "The page opens without a login and shows the heading."');
    expect(prompt).toContain('### Text evidence: proof/1/ci-run.txt');
    expect(prompt).toContain('ci: all steps passed');
    expect(prompt).toContain('### Text evidence: proof/1/page-firefox.txt');
    expect(images).toEqual([
      join(directory, 'proof/1/page-chrome.png'),
      join(directory, 'proof/1/page-firefox.png'),
    ]);
    // -C follows the images, so the prompt is not taken for one more image.
    expect(state.codex[0].args.at(-3)).toBe('-C');
  });

  test('passes a ruling as settled only when someone with access to the repo posted it', async () => {
    const { state, run } = world();
    await run();
    const { prompt } = state.codex[0];
    expect(prompt).toContain('These are settled. Do not raise these findings again.');
    expect(prompt).toContain('F1: overruled. Basis: scope. The issue asks for one heading');
    expect(prompt).not.toContain('Posted by a passer-by');
  });

  test('lists what changed since the commit the proof was captured against', async () => {
    const { state, run } = world();
    await run();
    expect(state.calls.map((call) => call.line)).toContain(
      `git -C ${state.codex[0].directory} diff --name-only ${SHA} ${SHA}`,
    );
    expect(state.codex[0].prompt).toContain(
      [
        "### Changes since the proof's commit",
        '',
        `Files changed between the commit the manifest names (${SHA}) and this head:`,
        '- proof/1/manifest.json',
        '- proof/1/page-chrome.png',
        'All of them are proof files.',
      ].join('\n'),
    );
  });

  test('names the files that are not proof files and changed after the proof was captured', async () => {
    const { state, run } = world((s) => {
      s.changedSinceProof = ['proof/1/manifest.json', 'app/page.tsx'];
    });
    await run();
    expect(state.codex[0].prompt).toContain('Not proof files: app/page.tsx.');
  });

  test('says so when the commit the manifest names is not in the history of the head', async () => {
    const { state, run } = world((s) => {
      s.proofCommitInHistory = false;
    });
    await run();
    expect(state.codex[0].prompt).toContain(
      `The commit the manifest names (${SHA}) is not in the history of this head.`,
    );
  });

  test('never passes a manifest commit that is not a commit id to git', async () => {
    const { state, run } = world((s) => {
      const manifest = JSON.parse(text.manifest);
      manifest.commit = '--output=/somewhere/else';
      s.checkoutFiles['proof/1/manifest.json'] = JSON.stringify(manifest);
    });
    await run();
    const git = state.calls.filter((call) => call.command === 'git');
    expect(git.some((call) => call.line.includes('--output='))).toBe(false);
    expect(state.codex[0].prompt).toContain('The manifest names no commit');
  });

  test('says so when there is no proof manifest', async () => {
    const { state, run } = world((s) => {
      s.checkoutFiles = {};
    });
    await run();
    expect(state.codex[0].prompt).toContain(
      'There is no proof manifest at this path in the checkout.',
    );
    expect(state.codex[0].images).toEqual([]);
  });

  test('leaves out what does not fit in one prompt, says so to the reviewer, and fails the status', async () => {
    const big = Array.from({ length: 4000 }, (_, index) => `+line ${index} ${'x'.repeat(40)}`);
    const { state, run } = world((s) => {
      s.diff = `${text.appDiff}diff --git a/app/big.ts b/app/big.ts\n--- /dev/null\n+++ b/app/big.ts\n@@ -0,0 +1,4000 @@\n${big.join('\n')}\n`;
    });
    expect(await run()).toBe(EXIT.failed);
    const { prompt } = state.codex[0];
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(128_000);
    expect(prompt).toContain("### app/big.ts\n\nNot shown: this file's diff is too large");
    expect(prompt).toContain('- app/big.ts'); // still in the changed-file list
    expect(prompt).toContain('+export default function Page() {'); // the small diffs stay
    expect(state.comments_posted).toHaveLength(1);
    expect(state.statuses.at(-1)).toMatchObject({
      state: 'failure',
      description: 'Too large for one prompt: the reviewer was not shown 2 files.',
    });
    // The test goes first, then the largest of the rest.
    expect(state.err.join('\n')).toContain(
      'Not shown to the reviewer: app/page.test.tsx, app/big.ts.',
    );
  });
});

describe('any error on the way sets a failing status (criterion 5)', () => {
  test.each([
    ['the diff cannot be read', 'gh pr diff', 'reading the diff'],
    ['the changed files cannot be read', '/pulls/2/files', 'reading the diff'],
    ['the statuses cannot be read', '/status?', 'reading the Vercel status'],
    ['main cannot be fetched', 'git fetch --quiet origin main', "reading the reviewer's"],
    ['the comments cannot be read', 'issues/2/comments?per_page', 'reading the comments'],
    ['the head cannot be checked out', 'git worktree add', 'checking out the head'],
    ['the reviewer fails', 'codex exec', 'running the reviewer'],
    ['the comment cannot be posted', 'issues/2/comments --input', 'posting the verdict'],
  ])('when %s', async (_name, fragment, stage) => {
    const { state, run } = world((s) => {
      s.fail = (line) => line.includes(fragment);
    });
    expect(await run()).toBe(EXIT.error);
    const last = state.statuses.at(-1);
    expect(last.sha).toBe(SHA);
    expect(last.state).toBe('failure');
    expect(last.description).toContain(`The review script stopped on an error while ${stage}`);
    expect(state.statuses.some((status) => status.state === 'success')).toBe(false);
  });

  test('when the reviewer writes no verdict', async () => {
    const { state, run } = world((s) => {
      s.verdictRaw = null;
    });
    expect(await run()).toBe(EXIT.error);
    expect(state.comments_posted).toEqual([]);
    expect(state.statuses.at(-1).state).toBe('failure');
  });

  test('when the verdict is not JSON: it is still posted as written, and the status fails', async () => {
    const { state, run } = world((s) => {
      s.verdictRaw = 'I could not finish the review.';
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.comments_posted[0]).toContain('I could not finish the review.');
    expect(state.statuses.at(-1)).toMatchObject({
      state: 'failure',
      description: 'The reviewer gave no verdict that can be read.',
    });
  });

  test('when the linked issue has no numbered criteria', async () => {
    const response = recorded.pullRequest();
    response.data.repository.pullRequest.closingIssuesReferences.nodes[0].body = 'No list here.';
    const { state, run } = world((s) => {
      s.pullRequestResponses = [response];
    });
    expect(await run()).toBe(EXIT.error);
    expect(state.codex).toEqual([]);
    expect(state.statuses.at(-1).state).toBe('failure');
  });

  test('when the head moves while the pull request is being read', async () => {
    const moved = recorded.pullRequest();
    moved.data.repository.pullRequest.headRefOid = 'f'.repeat(40);
    const { state, run } = world((s) => {
      s.pullRequestResponses = [recorded.pullRequest(), moved];
    });
    expect(await run()).toBe(EXIT.error);
    expect(state.codex).toEqual([]);
    expect(state.statuses.at(-1)).toMatchObject({ sha: SHA, state: 'failure' });
  });

  test('when even the failing status cannot be posted, it says not to merge', async () => {
    const { state, run } = world((s) => {
      s.fail = (line) => line.includes('codex exec') || line.includes('state=failure');
    });
    expect(await run()).toBe(EXIT.error);
    expect(state.statuses.map((status) => status.state)).toEqual(['pending']);
    expect(state.err.join('\n')).toContain(`Do not merge commit ${SHA}`);
  });

  test('the worktree is removed after an error too', async () => {
    const { state, run } = world((s) => {
      s.fail = (line) => line.includes('codex exec');
    });
    await run();
    expect(state.events).toContain('worktree removed');
    expect(existsSync(state.worktrees[0].directory)).toBe(false);
  });
});

describe('gate rules 5 and 6 decide the status, not whether there is a review (criterion 6)', () => {
  test('a pull request from a fork is reviewed, and its status fails', async () => {
    const response = recorded.pullRequest();
    response.data.repository.pullRequest.isCrossRepository = true;
    const { state, run } = world((s) => {
      s.pullRequestResponses = [response];
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.codex).toHaveLength(1);
    expect(state.comments_posted).toHaveLength(1);
    expect(state.statuses.at(-1)).toMatchObject({
      state: 'failure',
      description: 'The pull request does not come from the repo itself.',
    });
  });

  test('a pull request that closes no issue has no criteria to be judged against: it is not reviewed', async () => {
    const response = recorded.pullRequest();
    response.data.repository.pullRequest.closingIssuesReferences = { totalCount: 0, nodes: [] };
    const { state, run } = world((s) => {
      s.pullRequestResponses = [response];
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.codex).toEqual([]);
    expect(state.worktrees).toEqual([]);
    expect(state.statuses.at(-1).description).toBe(
      'The pull request closes 0 issues, not exactly one. It was not reviewed.',
    );
  });

  test('a failed Vercel preview build fails the status of a reviewed pull request', async () => {
    const failed = JSON.parse(text.statuses);
    failed.statuses[0].state = 'failure';
    const { state, run } = world((s) => {
      s.statusResponses = [failed];
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.comments_posted).toHaveLength(1);
    expect(state.statuses.at(-1).description).toBe(
      'The Vercel preview build for this commit is failure.',
    );
  });

  test('waits for a Vercel preview build that is still running', async () => {
    const pending = JSON.parse(text.statuses);
    pending.statuses[0].state = 'pending';
    const { state, run } = world((s) => {
      s.statusResponses = [pending, pending, JSON.parse(text.statuses)];
    });
    expect(await run()).toBe(EXIT.passed);
    expect(state.sleeps).toBe(2);
    expect(state.statuses.at(-1).state).toBe('success');
  });

  test('gives up on a Vercel preview build that never finishes', async () => {
    const pending = JSON.parse(text.statuses);
    pending.statuses[0].state = 'pending';
    const { state, run } = world((s) => {
      s.statusResponses = [pending];
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.sleeps).toBe(29);
    expect(state.statuses.at(-1).description).toBe(
      'The Vercel preview build for this commit is pending.',
    );
  });
});

describe('a pull request that touches a gate file (criterion 7)', () => {
  test.each([
    ['the CI workflow', '.github/workflows/ci.yml'],
    ['the review script', 'review/run.mjs'],
    ["the reviewer's instructions", 'review/instructions.md'],
    ['the verdict schema', 'review/verdict.schema.json'],
    ['the ruleset definition', '.github/rulesets/main-gate.json'],
  ])('%s: the verdict is still posted, then a failing status says why', async (_name, path) => {
    const { state, run } = world((s) => {
      s.files += `${JSON.stringify({ filename: path, previous_filename: null })}\n`;
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.codex).toHaveLength(1);
    expect(state.comments_posted).toHaveLength(1);
    expect(state.comments_posted[0]).toContain(state.verdictRaw);
    expect(state.events.slice(-2)).toEqual(['comment', 'status:failure']);
    expect(state.statuses.at(-1)).toMatchObject({
      sha: SHA,
      state: 'failure',
      description:
        'It changes 1 gate file, so the human merges it by hand. The verdict itself is a pass.',
    });
  });

  test('with a failed preview build as well: still a verdict, and the status names the gate files first', async () => {
    const failed = JSON.parse(text.statuses);
    failed.statuses[0].state = 'failure';
    const { state, run } = world((s) => {
      s.files += `${JSON.stringify({ filename: '.github/workflows/ci.yml', previous_filename: null })}\n`;
      s.statusResponses = [failed];
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.comments_posted).toHaveLength(1);
    expect(state.statuses.at(-1).description).toBe(
      'It changes 1 gate file, so the human merges it by hand. The Vercel preview build for this commit is failure.',
    );
  });

  test('with no issue to judge it against: no review, and the status still names the gate files', async () => {
    const response = recorded.pullRequest();
    response.data.repository.pullRequest.closingIssuesReferences = { totalCount: 0, nodes: [] };
    const { state, run } = world((s) => {
      s.pullRequestResponses = [response];
      s.files += `${JSON.stringify({ filename: 'review/run.mjs', previous_filename: null })}\n`;
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.codex).toEqual([]);
    expect(state.statuses.at(-1).description).toBe(
      'It changes 1 gate file, so the human merges it by hand. The pull request closes 0 issues, not exactly one. It was not reviewed.',
    );
  });

  test('a gate file that only the diff names, as the old name of a rename, counts too', async () => {
    const { state, run } = world((s) => {
      s.diff = text.sampleDiff; // renames review/old-name.mjs to app/new-name.mjs
    });
    expect(await run()).toBe(EXIT.failed);
    expect(state.codex).toHaveLength(1);
    expect(state.statuses.at(-1).description).toMatch(/^It changes 1 gate file/);
  });
});

describe('the private-term check (criterion 8)', () => {
  const TERM = 'Article Summaries'; // in an added line of the recorded diff, in another case

  test('refuses before reviewing, with a status and local lines that never hold the term', async () => {
    const { state, run } = world();
    const path = termsFile(`# private\n${TERM}\n`);
    expect(await run({ env: { PRIVATE_TERMS_FILE: path } })).toBe(EXIT.failed);

    expect(state.codex).toEqual([]);
    expect(state.worktrees).toEqual([]);
    expect(state.comments_posted).toEqual([]);
    expect(state.statuses.at(-1)).toEqual({
      sha: SHA,
      state: 'failure',
      context: 'cross-model-review',
      description: 'A private term was found in this pull request; it was not reviewed.',
    });
    const everything = JSON.stringify([state.out, state.err, state.statuses]).toLowerCase();
    expect(everything).not.toContain(TERM.toLowerCase());
    expect(state.err).toContain(
      'Private term (line 2 of the terms file) in app/page.tsx, added line 2.',
    );
  });

  test('refuses a private term in a changed file name without naming the file', async () => {
    const { state, run } = world();
    const path = termsFile('globals.css\n');
    expect(await run({ env: { PRIVATE_TERMS_FILE: path } })).toBe(EXIT.failed);
    expect(state.codex).toEqual([]);
    expect(JSON.stringify([state.out, state.err, state.statuses])).not.toContain('globals.css');
    expect(state.err[0]).toBe(
      'Private term (line 1 of the terms file) in the name of changed file number 1 (its name is private).',
    );
  });

  test('reviews when the denylist is set and no term is found', async () => {
    const { state, run } = world();
    const path = termsFile('# nothing that the diff holds\nzebra crossing\n');
    expect(await run({ env: { PRIVATE_TERMS_FILE: path } })).toBe(EXIT.passed);
    expect(state.out).toContain('Private-term check: none of the 1 terms found.');
    expect(state.codex).toHaveLength(1);
  });

  test('with the variable unset it says the check was skipped, and reviews', async () => {
    const { state, run } = world();
    expect(await run({ env: {} })).toBe(EXIT.passed);
    expect(state.out).toContain(
      'PRIVATE_TERMS_FILE is not set: the private-term check was skipped.',
    );
    expect(state.codex).toHaveLength(1);
  });

  test('fails closed when the denylist file cannot be read', async () => {
    const { state, run } = world();
    expect(await run({ env: { PRIVATE_TERMS_FILE: join(tmpdir(), 'no-such-terms-file') } })).toBe(
      EXIT.error,
    );
    expect(state.codex).toEqual([]);
    expect(state.statuses.at(-1).state).toBe('failure');
  });
});

describe('where the instructions and the schema come from', () => {
  const main = {
    'review/instructions.md': 'INSTRUCTIONS AS THEY ARE ON MAIN\n',
    'review/verdict.schema.json': '{"type":"object","title":"the schema on main"}\n',
  };

  test('from origin/main, not from the working tree', async () => {
    const { state, run } = world((s) => {
      s.main = main;
    });
    expect(await run({ bootstrap: false })).toBe(EXIT.passed);
    expect(state.calls.map((call) => call.line)).toContain('git fetch --quiet origin main');
    expect(state.codex[0].prompt).toContain('INSTRUCTIONS AS THEY ARE ON MAIN');
    expect(state.codex[0].prompt).not.toContain('You are the **reviewer**');
    expect(state.codex[0].schema).toBe(main['review/verdict.schema.json']);
  });

  test('refuses to run when review/ here differs from origin/main', async () => {
    const { state, run } = world((s) => {
      s.main = main;
      s.scriptDiffersFromMain = true;
    });
    expect(await run({ bootstrap: false })).toBe(EXIT.error);
    expect(state.codex).toEqual([]);
    expect(state.statuses.at(-1).state).toBe('failure');
  });

  test('without --bootstrap, fails when main has no gate yet', async () => {
    const { state, run } = world();
    expect(await run({ bootstrap: false })).toBe(EXIT.error);
    expect(state.codex).toEqual([]);
    expect(state.statuses.at(-1).state).toBe('failure');
  });

  test('--bootstrap reads them from the working tree while main has no gate', async () => {
    const { state, run } = world();
    expect(await run({ bootstrap: true })).toBe(EXIT.passed);
    expect(state.codex[0].prompt).toContain('You are the **reviewer**');
  });

  test('--bootstrap is refused once main has the gate', async () => {
    const { state, run } = world((s) => {
      s.main = main;
    });
    expect(await run({ bootstrap: true })).toBe(EXIT.error);
    expect(state.codex).toEqual([]);
    expect(state.statuses.at(-1).state).toBe('failure');
  });
});
