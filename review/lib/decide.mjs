// The one place that decides the `cross-model-review` status (spec 13.4). Pure: it reads what it
// is given and returns the state with a description that says why. Anything it cannot read is a
// failure.

import { gateFilesIn } from './gate-files.mjs';

export const STATUS_CONTEXT = 'cross-model-review';

// GitHub refuses a status description longer than this.
const DESCRIPTION_LIMIT = 140;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// The commit status that Vercel posts for a build of this project: who posts it, under which
// context, and where its link points. A status that anyone else posts under that name is not
// read.
export const VERCEL_CONTEXT = 'Vercel';
export const VERCEL_BOT = 'vercel[bot]';
export const VERCEL_SCOPE = 'retyk';
export const VERCEL_PROJECT_NAME = 'article-summarizer';
export const VERCEL_PROJECT = `https://vercel.com/${VERCEL_SCOPE}/${VERCEL_PROJECT_NAME}/`;

function newestVercelStatus(statuses) {
  const fromVercel = (Array.isArray(statuses) ? statuses : []).filter(
    (status) =>
      status?.context === VERCEL_CONTEXT &&
      status.creator === VERCEL_BOT &&
      typeof status.target_url === 'string' &&
      status.target_url.startsWith(VERCEL_PROJECT),
  );
  if (fromVercel.length === 0) return null;
  return fromVercel.reduce((a, b) => (String(b.created_at) > String(a.created_at) ? b : a));
}

// The state of the newest such status: success, pending, failure, or missing.
export function vercelState(statuses) {
  const newest = newestVercelStatus(statuses);
  if (newest === null) return 'missing';
  if (newest.state === 'success' || newest.state === 'pending') return newest.state;
  return 'failure';
}

// The id of the deployment that the newest such status links to, or null.
export function vercelDeploymentId(statuses) {
  const id = newestVercelStatus(statuses)?.target_url.slice(VERCEL_PROJECT.length);
  return typeof id === 'string' && /^[A-Za-z0-9]+$/.test(id) ? id : null;
}

// Rule 5 counts only a preview, and a status does not say what was built: Vercel's status for a
// production build is the same as for a preview. `deployment` is Vercel's own record of the
// deployment that the status links to. Returns what is wrong with it, or null.
function deploymentProblem(statuses, deployment) {
  const id = vercelDeploymentId(statuses);
  const read =
    isObject(deployment) &&
    id !== null &&
    deployment.id === `dpl_${id}` &&
    deployment.name === VERCEL_PROJECT_NAME;
  if (!read) {
    return 'The deployment that the Vercel status links to could not be read, so it is not known to be a preview.';
  }
  if (deployment.target === 'production') {
    return 'The Vercel build for this commit is a production deployment, not a preview.';
  }
  if (deployment.target !== 'preview') {
    return 'The Vercel build for this commit is not known to be a preview.';
  }
  if (deployment.readyState !== 'READY') return 'The Vercel preview for this commit is not ready.';
  return null;
}

// The one issue of this repo that the pull request closes, or null when there is not exactly one.
export function linkedIssue(pullRequest) {
  const closes = Array.isArray(pullRequest?.closingIssues) ? pullRequest.closingIssues : [];
  const one = pullRequest?.closingIssuesTotal === 1 && closes.length === 1;
  return one && closes[0].sameRepository === true ? closes[0] : null;
}

// Gate rules 5 and 6: the Vercel preview built, and the pull request comes from the repo itself
// and links exactly one issue.
export function pullRequestProblems({ pullRequest, statuses, deployment }) {
  const problems = [];
  if (pullRequest?.isCrossRepository !== false) {
    problems.push('The pull request does not come from the repo itself.');
  }
  const closes = Array.isArray(pullRequest?.closingIssues) ? pullRequest.closingIssues : [];
  if (pullRequest?.closingIssuesTotal !== 1 || closes.length !== 1) {
    const count = Number.isInteger(pullRequest?.closingIssuesTotal)
      ? pullRequest.closingIssuesTotal
      : closes.length;
    problems.push(`The pull request closes ${plural(count, 'issue')}, not exactly one.`);
  } else if (linkedIssue(pullRequest) === null) {
    problems.push('The issue the pull request closes belongs to another repository.');
  }
  const vercel = vercelState(statuses);
  if (vercel === 'missing') {
    problems.push('This commit has no Vercel status, so its preview build is not known.');
  } else if (vercel === 'pending') {
    problems.push('The Vercel preview build for this commit has not finished.');
  } else if (vercel !== 'success') {
    problems.push('The Vercel preview build for this commit failed.');
  } else {
    const problem = deploymentProblem(statuses, deployment);
    if (problem !== null) problems.push(problem);
  }
  return problems;
}

// Gate rules 2, 3 and 7, read from the reviewer's verdict.
export function verdictProblems(verdict, criterionNumbers) {
  if (!isObject(verdict)) return ['The reviewer gave no verdict that can be read.'];
  const problems = [];

  if (verdict.verdict !== 'pass') {
    problems.push(
      verdict.verdict === 'fail' ? 'Verdict: fail.' : 'The verdict is not pass or fail.',
    );
  }

  if (!Array.isArray(verdict.findings)) {
    problems.push('The verdict has no list of findings.');
  } else {
    const blocking = verdict.findings.filter((finding) => finding?.severity !== 'non-blocking');
    if (blocking.length > 0) problems.push(`${plural(blocking.length, 'blocking finding')}.`);
  }

  if (!Array.isArray(criterionNumbers) || criterionNumbers.length === 0) {
    problems.push('There are no numbered criteria to mark.');
  } else if (!Array.isArray(verdict.criteria)) {
    problems.push('The verdict has no list of criteria.');
  } else {
    const marked = verdict.criteria.map((criterion) => criterion?.number);
    const list = (numbers) => [...new Set(numbers)].join(', ');
    const missing = criterionNumbers.filter((number) => !marked.includes(number));
    const unknown = marked.filter((number) => !criterionNumbers.includes(number));
    const twice = marked.filter((number, index) => marked.indexOf(number) !== index);
    const unmet = verdict.criteria.filter((criterion) => criterion?.met !== true);
    const refused = verdict.criteria.filter((criterion) => criterion?.evidence_accepted !== true);
    if (missing.length > 0) problems.push(`Criteria missing from the verdict: ${list(missing)}.`);
    if (unknown.length > 0) problems.push(`Criteria that are not in the issue: ${list(unknown)}.`);
    if (twice.length > 0) problems.push(`Criteria marked twice: ${list(twice)}.`);
    if (unmet.length > 0) {
      problems.push(`Criteria not met: ${list(unmet.map((criterion) => criterion?.number))}.`);
    }
    if (refused.length > 0) {
      problems.push(
        `Evidence not accepted for: ${list(refused.map((criterion) => criterion?.number))}.`,
      );
    }
  }
  return problems;
}

// What the status of a pull request that changes a gate file always says first; null when it
// changes none.
export function gateReason(changedFiles) {
  const gateFiles = gateFilesIn(Array.isArray(changedFiles) ? changedFiles : []);
  if (gateFiles.length === 0) return null;
  return `It changes ${plural(gateFiles.length, 'gate file')}, so the human merges it by hand.`;
}

export function describe(sentences) {
  const text = sentences.join(' ');
  return text.length <= DESCRIPTION_LIMIT ? text : `${text.slice(0, DESCRIPTION_LIMIT - 1)}…`;
}

// What is wrong with the proof, as far as a count can tell: the issue must say what proof it
// asks for, and the manifest must have an entry, with evidence, for each criterion. Whether the
// evidence shows what a criterion says is the reviewer's to judge, not this function's.
export function findProofProblems({ proof, criterionNumbers, proofAsked }) {
  if (!isObject(proof) || proof.manifestPath === null) return []; // no linked issue to prove
  const problems = [];
  if (proofAsked === null) problems.push('The linked issue has no Proof section.');
  if (proof.manifestText === null) {
    problems.push(`There is no proof manifest at ${proof.manifestPath}.`);
    return problems;
  }
  let entries = [];
  try {
    entries = JSON.parse(proof.manifestText).entries;
  } catch {
    // not JSON: no entry can be read from it
  }
  const covered = (Array.isArray(entries) ? entries : [])
    .filter((entry) => Array.isArray(entry?.evidence) && entry.evidence.length > 0)
    .map((entry) => entry.criterion);
  const missing = criterionNumbers.filter((number) => !covered.includes(number));
  if (missing.length > 0) {
    problems.push(`The proof manifest has no entry for criteria: ${missing.join(', ')}.`);
  }
  return problems;
}

// What changed on the pull request between the read that was reviewed and a read made just
// before the status is set. Each snapshot holds the head commit, the description, the issues
// the pull request closes and the criteria of the linked issue.
export function changesDuringReview(reviewed, now) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changes = [];
  if (now.headSha !== reviewed.headSha) {
    changes.push('The head of the pull request moved during the review.');
  }
  if (now.body !== reviewed.body) {
    changes.push('The description of the pull request changed during the review.');
  }
  if (!same(now.closes, reviewed.closes)) {
    changes.push('The issue the pull request closes changed during the review.');
  } else if (!same(now.criteria, reviewed.criteria)) {
    changes.push('The criteria of the linked issue changed during the review.');
  }
  return changes;
}

// A pass only when the verdict is `pass`, no finding is blocking, the verdict marks exactly the
// issue's criteria with each met and its evidence accepted, rules 5 and 6 hold (`deployment` is
// Vercel's record of the build, which must be a preview), no changed file
// is a gate file, the description has its context pack and every spec section it names exists,
// nothing was left out of the review pack, the issue says what proof it asks for and the
// manifest has an entry for each criterion, and the pull request did not change while it was
// reviewed. `notShown` lists the files that did not fit; the generated lockfile and files that
// are not text, which the pack only names, are not among them.
export function decideStatus({
  verdict,
  criterionNumbers,
  pullRequest,
  statuses,
  deployment,
  changedFiles,
  notShown,
  missingSpecSections,
  contextPackProblems,
  proofProblems,
  changedDuringReview,
}) {
  const gate = gateReason(changedFiles);
  const problems = [
    ...pullRequestProblems({ pullRequest, statuses, deployment }),
    ...verdictProblems(verdict, criterionNumbers),
  ];
  if (!Array.isArray(changedFiles)) problems.push('The changed files are not known.');
  if (!Array.isArray(notShown)) {
    problems.push('It is not known what the reviewer was shown.');
  } else if (notShown.length > 0) {
    problems.push(`${plural(notShown.length, 'file')} left out of the review pack.`);
  }
  if (!Array.isArray(proofProblems)) {
    problems.push('It is not known whether the proof manifest covers the criteria.');
  } else {
    problems.push(...proofProblems);
  }
  if (!Array.isArray(contextPackProblems)) {
    problems.push('It is not known whether the description has its context pack.');
  } else {
    problems.push(...contextPackProblems);
  }
  if (!Array.isArray(missingSpecSections)) {
    problems.push('It is not known whether the spec sections the context pack names exist.');
  } else if (missingSpecSections.length > 0) {
    problems.push(
      `The context pack names spec sections that do not exist: ${missingSpecSections.join(', ')}.`,
    );
  }
  if (!Array.isArray(changedDuringReview)) {
    problems.push('It is not known whether the pull request changed during the review.');
  } else {
    problems.push(...changedDuringReview);
  }

  if (gate !== null) {
    const rest = problems.length > 0 ? problems : ['The verdict itself is a pass.'];
    return { state: 'failure', description: describe([gate, ...rest]) };
  }
  if (problems.length > 0) return { state: 'failure', description: describe(problems) };
  return {
    state: 'success',
    description: describe([
      `Verdict pass: all ${criterionNumbers.length} criteria met, evidence accepted.`,
    ]),
  };
}
