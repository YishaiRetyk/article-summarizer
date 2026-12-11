// The recorded inputs the tests run against, and where each came from.
//
// Recorded from the real thing:
//   pull-request.json  Pull request 10 of this repo, which closes issue 1: the answer to the
//                      script's own GraphQL query.
//   issue.json         Issue 1, as that answer carries it.
//   statuses.ndjson    The statuses of that pull request's head commit, as the script's own
//                      `gh api` call printed them: Vercel's two, pending and then success.
//   vercel-inspect-preview.json     What `vercel inspect --json` printed for the deployment
//                      that those statuses link to: a preview.
//   statuses-production.ndjson, vercel-inspect-production.json  The same two for commit e32226e
//                      of this branch, which Vercel built as the project's first deployment and
//                      therefore as production. It never had a preview.
//   verdict.json       The reviewer's output, from a run of this script's own review pack for
//                      issue 1 before any proof existed.
//   sample.diff        `git diff` of a scratch repo: an added, a renamed, a changed, a binary,
//                      a quoted-name and a deleted file.
//   app.diff           `git diff` of this repo's first commit of the app.
// Written by hand in the shape the tools return:
//   comments.ndjson    A verdict, a triage and two rulings, one object per line as `gh --jq`
//                      prints the REST list.
//   manifest.json      A proof manifest with the fields of spec 13.6.

import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

export const REPO = 'YishaiRetyk/article-summarizer';
export const NUMBER = 10; // the recorded pull request
export const text = {
  pullRequest: read('pull-request.json'),
  issue: read('issue.json'),
  statuses: read('statuses.ndjson'),
  statusesProduction: read('statuses-production.ndjson'),
  inspectPreview: read('vercel-inspect-preview.json'),
  inspectProduction: read('vercel-inspect-production.json'),
  verdict: read('verdict.json'),
  comments: read('comments.ndjson'),
  manifest: read('manifest.json'),
  appDiff: read('app.diff'),
  sampleDiff: read('sample.diff'),
};

const lines = (ndjson) =>
  ndjson
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

export const recorded = {
  pullRequest: () => JSON.parse(text.pullRequest),
  statuses: () => lines(text.statuses),
  statusesProduction: () => lines(text.statusesProduction),
  inspectPreview: () => JSON.parse(text.inspectPreview),
  inspectProduction: () => JSON.parse(text.inspectProduction),
  verdict: () => JSON.parse(text.verdict),
};

// The recorded verdict, changed into one that passes: no finding left, every criterion met with
// its evidence accepted.
export function passingVerdict() {
  const verdict = recorded.verdict();
  return {
    verdict: 'pass',
    findings: [],
    criteria: verdict.criteria.map((criterion) => ({
      ...criterion,
      met: true,
      evidence_accepted: true,
      note: '',
    })),
  };
}
