// The recorded inputs the tests run against, and where each came from.
//
// Recorded from the real thing:
//   statuses.ndjson    The statuses of the first commit pushed for issue 1, as the script's own
//                      `gh api` call printed them: Vercel's two, pending and then success.
//   issue.json         Issue 1 of this repo, read through GitHub's GraphQL API.
//   verdict.json       The reviewer's output, from a run of this script's own review pack for
//                      issue 1 before any proof existed.
//   sample.diff        `git diff` of a scratch repo: an added, a renamed, a changed, a binary,
//                      a quoted-name and a deleted file.
//   app.diff           `git diff` of this repo's first commit of the app.
// Written by hand in the shape the tools return, because no pull request existed yet:
//   pull-request.json  The GraphQL response for a pull request that closes issue 1.
//   comments.ndjson    The REST list, one object per line as `gh --jq` prints it.
//   manifest.json      A proof manifest with the fields of spec 13.6.

import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

export const REPO = 'YishaiRetyk/article-summarizer';
export const text = {
  pullRequest: read('pull-request.json'),
  issue: read('issue.json'),
  statuses: read('statuses.ndjson'),
  verdict: read('verdict.json'),
  comments: read('comments.ndjson'),
  manifest: read('manifest.json'),
  appDiff: read('app.diff'),
  sampleDiff: read('sample.diff'),
};

export const recorded = {
  pullRequest: () => JSON.parse(text.pullRequest),
  statuses: () =>
    text.statuses
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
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
