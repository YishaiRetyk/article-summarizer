// One run of the review script on one pull request (spec 13.4). Every effect outside this
// process goes through `exec`, so the whole run can be tested against recorded inputs.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GEMINI, agyArguments, agyInput, verdictFrom } from './agy.mjs';
import { REVIEWER, codexArguments } from './codex.mjs';
import { nextRound, rulingsIn, verdictComment } from './comments.mjs';
import { parseCriteria } from './criteria.mjs';
import {
  STATUS_CONTEXT,
  changesDuringReview,
  decideStatus,
  describe,
  findProofProblems,
  gateReason,
  linkedIssue,
  vercelDeploymentId,
  vercelState,
} from './decide.mjs';
import { parseDiff, pathsIn } from './diff.mjs';
import {
  addWorktree,
  fetchCommits,
  filesTouchedSince,
  git,
  headOfPullRequest,
  isAncestor,
  measureAtCommit,
  mergeBase,
  readDiff,
  removeWorktree,
  repositoryOfOrigin,
} from './git.mjs';
import {
  postComment,
  postStatus,
  readComments,
  readPullRequest,
  readRepository,
  readStatuses,
} from './github.mjs';
import { contextPackOf, fitPack, packBlocks, proofSectionOf } from './pack.mjs';
import {
  PRIVATE_TERM_CODE,
  PRIVATE_TERM_DESCRIPTION,
  describeMatch,
  findPrivateTerms,
  parseTerms,
  sayWithout,
} from './private-terms.mjs';
import { measureInside, readInside, readProof } from './proof.mjs';
import { contextPackProblems, namedSections, readSections } from './spec.mjs';
import { readDeployment } from './vercel.mjs';

const INSTRUCTIONS = 'review/instructions.md';
const SCHEMA = 'review/verdict.schema.json';
const RULES = 'AGENTS.md';
const SPEC = 'docs/spec.md';

// How long to wait for a Vercel preview build that is still running: 30 reads, 10 s apart.
const VERCEL_READS = 30;
const VERCEL_PAUSE_MS = 10_000;

export const EXIT = { passed: 0, failed: 1, error: 2 };

// The reviewers a run can choose (issue 25), by the name `--reviewer` takes. codex is the default.
export const REVIEWERS = { codex: REVIEWER, gemini: GEMINI };

// The reviewer's instructions, the verdict schema and the project rules the reviewer is shown
// come from main, so a pull request cannot change what judges it. With `bootstrap` they come
// from the working tree, and only while main has no gate yet.
function readGate({ exec, root, bootstrap }) {
  git(exec, ['fetch', '--quiet', 'origin', 'main']);
  const onMain = (path) => {
    try {
      return git(exec, ['show', `origin/main:${path}`], { quiet: true });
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
      rules: readFileSync(join(root, RULES), 'utf8'),
    };
  }
  const rules = onMain(RULES);
  if (instructions === null || schema === null || rules === null) {
    throw new Error('origin/main has no gate yet. The pull request that adds it uses --bootstrap.');
  }
  try {
    git(exec, ['diff', '--quiet', 'origin/main', '--', 'review']);
  } catch {
    throw new Error(
      'review/ here differs from origin/main. Run the script from a checkout of main.',
    );
  }
  return { instructions, schema, rules };
}

// The criteria the reviewer marks. A pull request without exactly one issue, or an issue without
// a numbered list, has none: it is still reviewed, and its status fails.
function readCriteria(pullRequest) {
  const issue = linkedIssue(pullRequest);
  if (issue === null) {
    return {
      issue,
      criteria: [],
      noCriteria: 'the pull request does not close exactly one issue.',
    };
  }
  try {
    return { issue, criteria: parseCriteria(issue.body), noCriteria: null };
  } catch (error) {
    return { issue, criteria: [], noCriteria: error.message };
  }
}

// What the status rests on that can change without a new commit: the description, the issues
// the pull request closes and the criteria of the linked issue; and the head itself.
function snapshot(pullRequest) {
  return {
    headSha: pullRequest.headSha,
    body: pullRequest.body,
    closes: {
      total: pullRequest.closingIssuesTotal,
      issues: pullRequest.closingIssues.map((issue) => [issue.number, issue.sameRepository]),
    },
    criteria: readCriteria(pullRequest).criteria,
  };
}

// What changed after the commit the proof was captured against. After that commit only proof
// files should change (spec 18, reading 15); the reviewer judges that, and cannot run git to
// find out.
function changesSinceProof({ exec, checkout, proof, sha }) {
  if (proof.commit === null) {
    return 'The manifest names no commit, so it cannot be told what changed after the capture.';
  }
  if (!isAncestor(exec, checkout, proof.commit, sha)) {
    return `The commit the manifest names (${proof.commit}) is not in the history of this head.`;
  }
  const touched = filesTouchedSince(exec, checkout, proof.commit, sha);
  if (touched.length === 0) return `None: the manifest names this head (${proof.commit}).`;
  const other = touched.filter((name) => !name.startsWith('proof/'));
  return [
    `Files that commits after the one the manifest names (${proof.commit}) touched:`,
    ...touched.map((name) => `- ${name}`),
    other.length === 0 ? 'All of them are proof files.' : `Not proof files: ${other.join(', ')}.`,
  ].join('\n');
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

// The pull request could not be read, so its head commit is asked of git instead, and a failing
// status is set on it: an earlier passing status on that commit must not stand after a run that
// reviewed nothing. Only when this second route fails too is nothing posted.
function failWithoutPullRequest({ exec, number, repo, log, warn }) {
  try {
    const sha = headOfPullRequest(exec, number);
    const description = 'The review script could not read the pull request. Nothing was reviewed.';
    postStatus(exec, repo ?? repositoryOfOrigin(exec), sha, { state: 'failure', description });
    log(`${STATUS_CONTEXT} on ${sha}: failure. ${description}`);
  } catch (error) {
    warn('The head commit could not be learned from git either. No status was set.');
    warn(String(error?.stack ?? error));
  }
}

export async function review({
  number,
  bootstrap = false,
  reviewer = 'codex',
  env,
  exec,
  root,
  log,
  warn,
  sleep,
}) {
  if (!Object.hasOwn(REVIEWERS, reviewer)) {
    throw new Error(`The reviewer is codex or gemini, not ${reviewer}.`);
  }
  const model = REVIEWERS[reviewer];
  let repo = null;
  let pullRequest;
  try {
    repo = readRepository(exec);
    pullRequest = readPullRequest(exec, repo, number);
  } catch (error) {
    warn('The pull request could not be read.');
    warn(String(error?.stack ?? error));
    failWithoutPullRequest({ exec, number, repo, log, warn });
    return EXIT.error;
  }
  const sha = pullRequest.headSha;
  const setStatus = (state, description, targetUrl) => {
    postStatus(exec, repo, sha, { state, description, targetUrl });
    log(`${STATUS_CONTEXT} on ${sha}: ${state}. ${description}`);
  };

  let scratch = null;
  let checkout = null;
  // Removes the temporary checkout. An error here is an error like any other, but the
  // directory goes even when git cannot unregister the worktree.
  const cleanUp = () => {
    const [worktree, directory] = [checkout, scratch];
    checkout = null;
    scratch = null;
    try {
      if (worktree !== null) removeWorktree(exec, worktree);
    } finally {
      if (directory !== null) rmSync(directory, { recursive: true, force: true });
    }
  };

  // From here on the commit is known, so every way out sets a status on it.
  let stage = 'starting';
  let changedFiles = null;
  try {
    // Clears a status left by an earlier run on this commit.
    setStatus('pending', 'The review is running.');

    stage = 'reading the diff';
    fetchCommits(exec, pullRequest.baseSha, sha);
    const diffSections = parseDiff(readDiff(exec, pullRequest.baseSha, sha));
    changedFiles = pathsIn(diffSections);

    stage = 'checking for private terms';
    if (env.PRIVATE_TERMS_FILE) {
      const terms = parseTerms(readFileSync(env.PRIVATE_TERMS_FILE, 'utf8'));
      const matches = findPrivateTerms({ terms, paths: changedFiles, sections: diffSections });
      if (matches.length > 0) {
        // Nothing said here may repeat a term, not even a word of the fixed message: each text
        // is checked against the denylist, and gives way to a code, or to nothing.
        for (const match of matches) {
          const line = describeMatch(match, terms);
          if (line !== '') warn(line);
        }
        const description = sayWithout(terms, PRIVATE_TERM_DESCRIPTION, PRIVATE_TERM_CODE);
        postStatus(exec, repo, sha, { state: 'failure', description });
        const said = sayWithout(
          terms,
          `${STATUS_CONTEXT} on ${sha}: failure. ${description}`,
          PRIVATE_TERM_CODE,
        );
        if (said !== '') log(said);
        return EXIT.failed;
      }
      log(`Private-term check: none of the ${terms.length} terms found.`);
    } else {
      log('PRIVATE_TERMS_FILE is not set: the private-term check was skipped.');
    }

    stage = "reading the reviewer's instructions and the verdict schema";
    const gate = readGate({ exec, root, bootstrap });

    stage = 'reading the comments';
    const comments = readComments(exec, repo, number);

    stage = 'checking out the head';
    scratch = mkdtempSync(join(tmpdir(), 'cross-model-review-'));
    addWorktree(exec, join(scratch, 'checkout'), sha);
    checkout = join(scratch, 'checkout');

    stage = 'assembling the review pack';
    const { issue, criteria, noCriteria } = readCriteria(pullRequest);
    const proof = readProof(checkout, issue?.number);
    if (proof.manifestText !== null) {
      proof.sinceCommit = changesSinceProof({ exec, checkout, proof, sha });
    }
    // The reviewer cannot open the spec, so the pack carries the sections the context pack names,
    // as they are at the head of the pull request.
    const contextPack = contextPackOf(pullRequest.body);
    const named = namedSections(contextPack);
    const specText = named.length === 0 ? null : readInside(checkout, SPEC);
    const spec = { named, ...readSections(specText, named) };
    // A file that is not text is named in the pack by its size and its SHA-256: as it is at the
    // head, or, when the pull request deletes it, as it was at the commit the diff starts from.
    const files = new Map();
    const binary = diffSections.filter((section) => section.binary);
    const base = binary.length > 0 ? mergeBase(exec, pullRequest.baseSha, sha) : null;
    for (const { path } of binary) {
      const atHead = measureInside(checkout, path);
      const atBase = atHead === null ? measureAtCommit(exec, base, path) : null;
      if (atHead !== null) files.set(path, atHead);
      else if (atBase !== null) files.set(path, { ...atBase, deleted: true });
    }
    const { pack, notShown } = fitPack(
      packBlocks({
        instructions: gate.instructions,
        rules: gate.rules,
        spec,
        repo,
        pullRequest,
        issue,
        criteria,
        noCriteria,
        rulings: rulingsIn(comments),
        changedFiles,
        proof,
        diffSections,
        files,
      }),
    );
    log(`The review pack is ${Buffer.byteLength(pack)} bytes.`);
    if (notShown.length > 0) warn(`Not shown to the reviewer: ${notShown.join(', ')}.`);
    if (spec.missing.length > 0) {
      warn(`The spec has no section for: ${spec.missing.join(', ')}.`);
    }
    const packPath = join(scratch, 'review-pack.md');
    const schemaPath = join(scratch, 'verdict.schema.json');
    const outputPath = join(scratch, 'verdict.json');
    writeFileSync(packPath, pack);
    writeFileSync(schemaPath, gate.schema);

    stage = 'running the reviewer';
    log(`Running the reviewer (${model}) on ${sha}.`);
    let raw;
    if (reviewer === 'gemini') {
      // The second reviewer reads the pack as messages on standard input, from a file, and runs in
      // an empty directory of its own. An answer that fails the schema is an error.
      const { input, parts } = agyInput(
        pack,
        proof.images.map((image) => image.path),
      );
      const inputPath = join(scratch, 'review-pack.ndjson');
      const directory = join(scratch, 'empty');
      writeFileSync(inputPath, input);
      mkdirSync(directory);
      const output = exec('agy', agyArguments({ schemaPath }), {
        stdinFile: inputPath,
        cwd: directory,
      });
      const answer = verdictFrom(output, parts);
      raw = answer.raw;
      log(
        `The second reviewer answered in ${parts} parts, in ${answer.result.duration_seconds} s; tokens: ${JSON.stringify(answer.result.usage ?? null)}.`,
      );
    } else {
      // The pack is the reviewer's standard input, from a file: it ends, so nothing can wait on it.
      exec(
        'codex',
        codexArguments({
          schemaPath,
          outputPath,
          directory: checkout,
          images: proof.images.map((image) => image.file),
        }),
        { stdinFile: packPath, show: true },
      );
      raw = existsSync(outputPath) ? readFileSync(outputPath, 'utf8') : '';
      if (raw.trim() === '') throw new Error('The reviewer wrote no verdict.');
    }

    // The verdict is posted first: whatever goes wrong after this, it is on the pull request.
    stage = 'posting the verdict';
    const round = nextRound(comments);
    const commentUrl = postComment(
      exec,
      repo,
      number,
      verdictComment({ reviewer: model, round, sha, raw }),
    );
    log(`Verdict of round ${round} posted: ${commentUrl}`);

    // Nothing below needs the checkout. It goes now, so that setting the status is the last
    // thing the script does.
    stage = 'removing the temporary checkout';
    cleanUp();

    stage = 'reading the Vercel status';
    const statuses = await statusesOnceVercelSettles({ exec, repo, sha, sleep, log });

    // A status does not say whether Vercel built a preview or production, so the deployment it
    // links to is read from Vercel. When that fails the status fails: nothing is assumed.
    stage = 'reading the Vercel deployment';
    let deployment = null;
    const deploymentId = vercelState(statuses) === 'success' ? vercelDeploymentId(statuses) : null;
    if (deploymentId !== null) {
      try {
        deployment = readDeployment(exec, deploymentId);
      } catch (error) {
        warn(`The deployment ${deploymentId} could not be read from Vercel.`);
        warn(String(error?.message ?? error));
      }
    }

    // The issue link and its criteria can change without a new commit, so they are read again
    // now, just before the status is set.
    stage = 'reading the pull request again';
    const now = readPullRequest(exec, repo, number);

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
      pullRequest: now,
      statuses,
      deployment,
      changedFiles,
      notShown,
      missingSpecSections: spec.missing,
      contextPackProblems: contextPackProblems(contextPack),
      proofProblems: findProofProblems({
        proof,
        criterionNumbers: criteria.map((criterion) => criterion.number),
        proofAsked: issue === null ? null : proofSectionOf(issue.body),
      }),
      changedDuringReview: changesDuringReview(snapshot(pullRequest), snapshot(now)),
    });
    setStatus(decision.state, decision.description, commentUrl);
    return decision.state === 'success' ? EXIT.passed : EXIT.failed;
  } catch (error) {
    warn(`The review script failed while ${stage}.`);
    warn(String(error?.stack ?? error));
    try {
      // A pull request that changes a gate file is told so whatever else went wrong.
      const sentences = [`The review script stopped on an error while ${stage}.`];
      const gate = gateReason(changedFiles);
      setStatus('failure', describe(gate === null ? sentences : [gate, ...sentences]));
    } catch {
      warn(`The failing status could not be posted either. Do not merge commit ${sha}.`);
    }
    try {
      cleanUp();
    } catch {
      warn('The temporary checkout could not be removed.');
    }
    return EXIT.error;
  }
}
