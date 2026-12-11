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
  if (!pullRequest || !/^[0-9a-f]{40}$/.test(pullRequest.headRefOid ?? '')) {
    throw new Error('GitHub returned no such pull request.');
  }
  const closing = pullRequest.closingIssuesReferences ?? { totalCount: 0, nodes: [] };
  return {
    number: pullRequest.number,
    url: pullRequest.url,
    headSha: pullRequest.headRefOid,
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

// Every changed file name, with the old name of a renamed file: both count as changed.
export function readChangedFiles(exec, repo, number) {
  const output = exec('gh', [
    'api',
    '--paginate',
    `repos/${repo}/pulls/${number}/files?per_page=100`,
    '--jq',
    '.[] | {filename, previous_filename}',
  ]);
  const names = lines(output).flatMap((file) => [file.filename, file.previous_filename]);
  return [...new Set(names.filter((name) => typeof name === 'string' && name !== ''))];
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

export function readDiff(exec, repo, number) {
  return exec('gh', ['pr', 'diff', String(number), '--repo', repo]);
}

export function readStatuses(exec, repo, sha) {
  const output = exec('gh', ['api', `repos/${repo}/commits/${sha}/status?per_page=100`]);
  const statuses = JSON.parse(output).statuses;
  if (!Array.isArray(statuses)) throw new Error('GitHub returned no statuses for the commit.');
  return statuses;
}

export function postStatus(exec, repo, sha, { state, description, targetUrl }) {
  const fields = [`state=${state}`, `context=${STATUS_CONTEXT}`, `description=${description}`];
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
