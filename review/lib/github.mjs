// Everything the script reads from GitHub and writes to it, through `gh`. `exec` runs a command
// and returns its standard output; it throws when the command fails.

import { STATUS_CONTEXT } from './decide.mjs';

const PULL_REQUEST_QUERY = `
query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      number
      url
      headRefOid
      baseRefOid
      isCrossRepository
      body
      closingIssuesReferences(first: 10) {
        totalCount
        nodes { number title body repository { nameWithOwner } }
      }
    }
  }
}`;

const lines = (output) =>
  output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));

export function readRepository(exec) {
  const repo = exec('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']);
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo.trim())) throw new Error('Cannot tell which repo this is.');
  return repo.trim();
}

// The response of the query above, as the rest of the script reads it.
export function normalisePullRequest(response, repo) {
  const pullRequest = response?.data?.repository?.pullRequest;
  const commit = (id) => /^[0-9a-f]{40}$/.test(id ?? '');
  if (!pullRequest || !commit(pullRequest.headRefOid) || !commit(pullRequest.baseRefOid)) {
    throw new Error('GitHub returned no such pull request.');
  }
  const closing = pullRequest.closingIssuesReferences ?? { totalCount: 0, nodes: [] };
  return {
    number: pullRequest.number,
    url: pullRequest.url,
    headSha: pullRequest.headRefOid,
    baseSha: pullRequest.baseRefOid,
    isCrossRepository: pullRequest.isCrossRepository,
    body: pullRequest.body ?? '',
    closingIssuesTotal: closing.totalCount,
    closingIssues: (closing.nodes ?? []).map((issue) => ({
      number: issue.number,
      title: issue.title,
      body: issue.body ?? '',
      sameRepository: issue.repository?.nameWithOwner?.toLowerCase() === repo.toLowerCase(),
    })),
  };
}

export function readPullRequest(exec, repo, number) {
  const [owner, name] = repo.split('/');
  const output = exec('gh', [
    'api',
    'graphql',
    '-f',
    `query=${PULL_REQUEST_QUERY}`,
    '-f',
    `owner=${owner}`,
    '-f',
    `repo=${name}`,
    '-F',
    `number=${number}`,
  ]);
  return normalisePullRequest(JSON.parse(output), repo);
}

export function readComments(exec, repo, number) {
  const output = exec('gh', [
    'api',
    '--paginate',
    `repos/${repo}/issues/${number}/comments?per_page=100`,
    '--jq',
    '.[] | {body, authorAssociation: .author_association, url: .html_url}',
  ]);
  return lines(output);
}

// Every status posted on the commit, with who posted it.
export function readStatuses(exec, repo, sha) {
  const output = exec('gh', [
    'api',
    '--paginate',
    `repos/${repo}/commits/${sha}/statuses?per_page=100`,
    '--jq',
    '.[] | {context, state, target_url, creator: .creator.login, created_at}',
  ]);
  return lines(output);
}

export function postStatus(exec, repo, sha, { state, description, targetUrl }) {
  const fields = [`state=${state}`, `context=${STATUS_CONTEXT}`];
  if (description) fields.push(`description=${description}`);
  if (targetUrl) fields.push(`target_url=${targetUrl}`);
  exec('gh', [
    'api',
    '--method',
    'POST',
    `repos/${repo}/statuses/${sha}`,
    ...fields.flatMap((field) => ['-f', field]),
  ]);
}

// Posts a comment and returns its URL.
export function postComment(exec, repo, number, body) {
  const output = exec(
    'gh',
    ['api', '--method', 'POST', `repos/${repo}/issues/${number}/comments`, '--input', '-'],
    { input: JSON.stringify({ body }) },
  );
  return JSON.parse(output).html_url;
}
