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
export const VERCEL_PROJECT = 'https://vercel.com/retyk/article-summarizer/';

// The state of the newest such status: success, pending, failure, or missing.
export function vercelState(statuses) {
  const fromVercel = (Array.isArray(statuses) ? statuses : []).filter(
    (status) =>
      status?.context === VERCEL_CONTEXT &&
      status.creator === VERCEL_BOT &&
      typeof status.target_url === 'string' &&
      status.target_url.startsWith(VERCEL_PROJECT),
  );
  if (fromVercel.length === 0) return 'missing';
  const newest = fromVercel.reduce((a, b) => (String(b.created_at) > String(a.created_at) ? b : a));
  if (newest.state === 'success' || newest.state === 'pending') return newest.state;
  return 'failure';
}

// The one issue of this repo that the pull request closes, or null when there is not exactly one.
export function linkedIssue(pullRequest) {
  const closes = Array.isArray(pullRequest?.closingIssues) ? pullRequest.closingIssues : [];
  const one = pullRequest?.closingIssuesTotal === 1 && closes.length === 1;
  return one && closes[0].sameRepository === true ? closes[0] : null;
}

// Gate rules 5 and 6: the Vercel preview built, and the pull request comes from the repo itself
// and links exactly one issue.
export function pullRequestProblems({ pullRequest, statuses }) {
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

// A pass only when the verdict is `pass`, no finding is blocking, the verdict marks exactly the
// issue's criteria with each met and its evidence accepted, rules 5 and 6 hold, no changed file
// is a gate file, every spec section the context pack names exists, and nothing was left out of
// the review pack (`notShown` lists the files that did not fit or are not text; the generated
// lockfile, which the pack only names, is not among them).
export function decideStatus({
  verdict,
  criterionNumbers,
  pullRequest,
  statuses,
  changedFiles,
  notShown,
  missingSpecSections,
}) {
  const gate = gateReason(changedFiles);
  const problems = [
    ...pullRequestProblems({ pullRequest, statuses }),
    ...verdictProblems(verdict, criterionNumbers),
  ];
  if (!Array.isArray(changedFiles)) problems.push('The changed files are not known.');
  if (!Array.isArray(notShown)) {
    problems.push('It is not known what the reviewer was shown.');
  } else if (notShown.length > 0) {
    problems.push(
      `The reviewer was not shown ${plural(notShown.length, 'file')}: too large for the pack, or not text.`,
    );
  }
  if (!Array.isArray(missingSpecSections)) {
    problems.push('It is not known whether the spec sections the context pack names exist.');
  } else if (missingSpecSections.length > 0) {
    problems.push(
      `The context pack names spec sections that do not exist: ${missingSpecSections.join(', ')}.`,
    );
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
