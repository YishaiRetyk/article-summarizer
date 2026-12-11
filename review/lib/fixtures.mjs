// The recorded inputs the tests run against, and where each came from.
//
// Recorded from the real thing:
//   statuses.json      GitHub's combined status of the first commit pushed for issue 1, with
//                      Vercel's status on it.
//   issue.json         Issue 1 of this repo, read through GitHub's GraphQL API.
//   verdict.json       The reviewer's output, from a run of this script's own review pack for
//                      issue 1 before any proof existed.
//   sample.diff        `git diff` of a scratch repo: an added, a renamed, a changed, a binary,
//                      a quoted-name and a deleted file.
//   app.diff           `git diff` of this repo's first commit of the app.
// Written by hand in the shape the tools return, because no pull request existed yet:
//   pull-request.json  The GraphQL response for a pull request that closes issue 1.
//   files.ndjson, comments.ndjson  The REST lists, one object per line as `gh --jq` prints them.
//   manifest.json      A proof manifest with the fields of spec 13.6.

import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

export const REPO = 'YishaiRetyk/article-summarizer';
export const text = {
  pullRequest: read('pull-request.json'),
  issue: read('issue.json'),
  statuses: read('statuses.json'),
  verdict: read('verdict.json'),
  files: read('files.ndjson'),
  comments: read('comments.ndjson'),
  manifest: read('manifest.json'),
  appDiff: read('app.diff'),
  sampleDiff: read('sample.diff'),
};

export const recorded = {
  pullRequest: () => JSON.parse(text.pullRequest),
  statuses: () => JSON.parse(text.statuses).statuses,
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
