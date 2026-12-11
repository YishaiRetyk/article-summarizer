// One run of the review script on one pull request (spec 13.4). Every effect outside this
// process goes through `exec`, so the whole run can be tested against recorded inputs.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEWER, codexArguments } from './codex.mjs';
import { nextRound, rulingsIn, verdictComment } from './comments.mjs';
import { parseCriteria } from './criteria.mjs';
import { STATUS_CONTEXT, decideStatus, describe, linkedIssue, vercelState } from './decide.mjs';
import { parseDiff, pathsIn } from './diff.mjs';
import {
  postComment,
  postStatus,
  readChangedFiles,
  readComments,
  readDiff,
  readPullRequest,
  readRepository,
  readStatuses,
} from './github.mjs';
import { fitPack, packBlocks } from './pack.mjs';
import {
  PRIVATE_TERM_DESCRIPTION,
  describeMatch,
  findPrivateTerms,
  parseTerms,
} from './private-terms.mjs';
import { readProof } from './proof.mjs';

const INSTRUCTIONS = 'review/instructions.md';
const SCHEMA = 'review/verdict.schema.json';

// How long to wait for a Vercel preview build that is still running: 30 reads, 10 s apart.
const VERCEL_READS = 30;
const VERCEL_PAUSE_MS = 10_000;

export const EXIT = { passed: 0, failed: 1, error: 2 };

// The reviewer's instructions and the verdict schema come from main, so a pull request cannot
// change what judges it. With `bootstrap` they come from the working tree, and only while main
// has no gate yet.
function readGate({ exec, root, bootstrap }) {
  exec('git', ['fetch', '--quiet', 'origin', 'main']);
  const onMain = (path) => {
    try {
      return exec('git', ['show', `origin/main:${path}`], { quiet: true });
    } catch {
      return null;
    }
  };
  const instructions = onMain(INSTRUCTIONS);
  const schema = onMain(SCHEMA);

  if (bootstrap) {
    if (instructions !== null || schema !== null) {
      throw new Error('--bootstrap is only for the pull request that adds the gate; main has it.');
    }
    return {
      instructions: readFileSync(join(root, INSTRUCTIONS), 'utf8'),
      schema: readFileSync(join(root, SCHEMA), 'utf8'),
    };
  }
  if (instructions === null || schema === null) {
    throw new Error('origin/main has no gate yet. The pull request that adds it uses --bootstrap.');
  }
  try {
    exec('git', ['diff', '--quiet', 'origin/main', '--', 'review']);
  } catch {
    throw new Error(
      'review/ here differs from origin/main. Run the script from a checkout of main.',
    );
  }
  return { instructions, schema };
}

async function statusesOnceVercelSettles({ exec, repo, sha, sleep, log }) {
  for (let read = 1; ; read += 1) {
    const statuses = readStatuses(exec, repo, sha);
    const state = vercelState(statuses);
    if ((state !== 'pending' && state !== 'missing') || read >= VERCEL_READS) return statuses;
    if (read === 1) log(`The Vercel status is ${state}; waiting for the preview build.`);
    await sleep(VERCEL_PAUSE_MS);
  }
}

// What changed between the commit the proof was captured against and the head. After that
// commit only proof files should change (spec 18, reading 15); the reviewer judges that, and
// cannot run git to find out.
function changesSinceProof({ exec, checkout, proof, sha }) {
  if (proof.commit === null) {
    return 'The manifest names no commit, so it cannot be told what changed after the capture.';
  }
  try {
    exec('git', ['-C', checkout, 'merge-base', '--is-ancestor', proof.commit, sha], {
      quiet: true,
    });
  } catch {
    return `The commit the manifest names (${proof.commit}) is not in the history of this head.`;
  }
  const changed = exec('git', ['-C', checkout, 'diff', '--name-only', proof.commit, sha])
    .split('\n')
    .filter((name) => name !== '');
  if (changed.length === 0) return `None: the manifest names this head (${proof.commit}).`;
  const other = changed.filter((name) => !name.startsWith('proof/'));
  return [
    `Files changed between the commit the manifest names (${proof.commit}) and this head:`,
    ...changed.map((name) => `- ${name}`),
    other.length === 0 ? 'All of them are proof files.' : `Not proof files: ${other.join(', ')}.`,
  ].join('\n');
}

export async function review({ number, bootstrap = false, env, exec, root, log, warn, sleep }) {
  const repo = readRepository(exec);
  const pullRequest = readPullRequest(exec, repo, number);
  const sha = pullRequest.headSha;
  const setStatus = (state, description, targetUrl) => {
    postStatus(exec, repo, sha, { state, description, targetUrl });
    log(`${STATUS_CONTEXT} on ${sha}: ${state}. ${description}`);
  };

  let scratch = null;
  let checkout = null;
  const cleanUp = () => {
    if (checkout !== null) {
      try {
        exec('git', ['worktree', 'remove', '--force', checkout], { quiet: true });
      } catch {
        warn(`The temporary worktree at ${checkout} could not be removed.`);
      }
      checkout = null;
    }
    if (scratch !== null) {
      try {
        rmSync(scratch, { recursive: true, force: true });
      } catch {
        warn(`The temporary directory ${scratch} could not be removed.`);
      }
      scratch = null;
    }
  };

  // From here on the commit is known, so every way out sets a status on it.
  let stage = 'starting';
  try {
    // Clears a status left by an earlier run on this commit.
    setStatus('pending', 'The review is running.');

    stage = 'reading the diff';
    const diffSections = parseDiff(readDiff(exec, repo, number));
    const changedFiles = [
      ...new Set([...readChangedFiles(exec, repo, number), ...pathsIn(diffSections)]),
    ];
    if (readPullRequest(exec, repo, number).headSha !== sha) {
      throw new Error('The head of the pull request moved while it was being read.');
    }

    stage = 'checking for private terms';
    if (env.PRIVATE_TERMS_FILE) {
      const terms = parseTerms(readFileSync(env.PRIVATE_TERMS_FILE, 'utf8'));
      const matches = findPrivateTerms({ terms, paths: changedFiles, sections: diffSections });
      if (matches.length > 0) {
        for (const match of matches) warn(describeMatch(match));
        setStatus('failure', PRIVATE_TERM_DESCRIPTION);
        return EXIT.failed;
      }
      log(`Private-term check: none of the ${terms.length} terms found.`);
    } else {
      log('PRIVATE_TERMS_FILE is not set: the private-term check was skipped.');
    }

    stage = 'reading the acceptance criteria';
    const issue = linkedIssue(pullRequest);
    if (issue === null) {
      // Without exactly one issue there are no criteria to judge the pull request against.
      const unreviewed = decideStatus({
        reviewed: false,
        pullRequest,
        statuses: readStatuses(exec, repo, sha),
        changedFiles,
      });
      setStatus(unreviewed.state, unreviewed.description);
      return EXIT.failed;
    }
    const criteria = parseCriteria(issue.body);

    stage = "reading the reviewer's instructions and the verdict schema";
    const gate = readGate({ exec, root, bootstrap });

    stage = 'reading the comments';
    const comments = readComments(exec, repo, number);

    stage = 'checking out the head';
    scratch = mkdtempSync(join(tmpdir(), 'cross-model-review-'));
    exec('git', ['fetch', '--quiet', 'origin', sha]);
    exec('git', ['worktree', 'add', '--quiet', '--detach', join(scratch, 'checkout'), sha]);
    checkout = join(scratch, 'checkout');
    if (exec('git', ['-C', checkout, 'rev-parse', 'HEAD']).trim() !== sha) {
      throw new Error('The checkout is not at the head of the pull request.');
    }

    stage = 'assembling the review pack';
    const proof = readProof(checkout, issue.number);
    if (proof.manifestText !== null) {
      proof.sinceCommit = changesSinceProof({ exec, checkout, proof, sha });
    }
    const { prompt, notShown } = fitPack(
      packBlocks({
        instructions: gate.instructions,
        repo,
        pullRequest,
        issue,
        criteria,
        rulings: rulingsIn(comments),
        changedFiles,
        proof,
        diffSections,
      }),
    );
    if (notShown.length > 0) {
      warn(`Too large for one prompt. Not shown to the reviewer: ${notShown.join(', ')}.`);
    }
    const schemaPath = join(scratch, 'verdict.schema.json');
    const outputPath = join(scratch, 'verdict.json');
    writeFileSync(schemaPath, gate.schema);

    stage = 'running the reviewer';
    log(`Running the reviewer (${REVIEWER}) on ${sha}.`);
    exec(
      'codex',
      codexArguments({
        schemaPath,
        outputPath,
        directory: checkout,
        images: proof.images.map((image) => image.file),
        prompt,
      }),
      { show: true },
    );
    const raw = existsSync(outputPath) ? readFileSync(outputPath, 'utf8') : '';
    if (raw.trim() === '') throw new Error('The reviewer wrote no verdict.');
    // Nothing below needs the checkout. It goes now, so that the status is the last thing done.
    cleanUp();

    stage = 'posting the verdict';
    const round = nextRound(comments);
    const commentUrl = postComment(
      exec,
      repo,
      number,
      verdictComment({ reviewer: REVIEWER, round, sha, raw }),
    );
    log(`Verdict of round ${round} posted: ${commentUrl}`);

    stage = 'reading the Vercel status';
    const statuses = await statusesOnceVercelSettles({ exec, repo, sha, sleep, log });

    stage = 'deciding the status';
    let verdict = null;
    try {
      verdict = JSON.parse(raw);
    } catch {
      warn('The verdict is not valid JSON.');
    }
    const decision = decideStatus({
      verdict,
      criterionNumbers: criteria.map((criterion) => criterion.number),
      pullRequest,
      statuses,
      changedFiles,
      notShown,
    });
    setStatus(decision.state, decision.description, commentUrl);
    return decision.state === 'success' ? EXIT.passed : EXIT.failed;
  } catch (error) {
    warn(`The review script failed while ${stage}.`);
    warn(String(error?.stack ?? error));
    try {
      setStatus('failure', describe([`The review script stopped on an error while ${stage}.`]));
    } catch {
      warn(`The failing status could not be posted either. Do not merge commit ${sha}.`);
    }
    return EXIT.error;
  } finally {
    cleanUp();
  }
}
