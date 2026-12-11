import { describe, expect, test } from 'vitest';
import { NUMBER, REPO, recorded, text } from './fixtures.mjs';
import {
  normalisePullRequest,
  postComment,
  postStatus,
  readComments,
  readStatuses,
} from './github.mjs';

const SHA = recorded.pullRequest().data.repository.pullRequest.headRefOid;

function answering(output) {
  const calls = [];
  const exec = (command, args, options) => {
    calls.push({ command, args, options });
    return output;
  };
  return { exec, calls };
}

describe('normalisePullRequest', () => {
  test('reads the recorded response', () => {
    const pullRequest = normalisePullRequest(recorded.pullRequest(), REPO);
    expect(pullRequest).toMatchObject({
      number: NUMBER,
      headSha: SHA,
      baseSha: '6c0f396580b1510c9559ab33ced7d07429823e8d',
      isCrossRepository: false,
      closingIssuesTotal: 1,
    });
    expect(pullRequest.closingIssues).toHaveLength(1);
    expect(pullRequest.closingIssues[0]).toMatchObject({
      number: 1,
      title: 'Skeleton and gate',
      sameRepository: true,
    });
    expect(pullRequest.closingIssues[0].body).toContain('## Acceptance criteria');
  });

  test('compares the repository of the issue without regard to case', () => {
    const pullRequest = normalisePullRequest(recorded.pullRequest(), REPO.toLowerCase());
    expect(pullRequest.closingIssues[0].sameRepository).toBe(true);
  });

  test('throws when GitHub knows no such pull request', () => {
    expect(() =>
      normalisePullRequest({ data: { repository: { pullRequest: null } } }, REPO),
    ).toThrow(/no such pull request/);
  });

  test.each(['headRefOid', 'baseRefOid'])('throws when %s is not a full commit id', (field) => {
    const response = recorded.pullRequest();
    response.data.repository.pullRequest[field] = 'e32226e';
    expect(() => normalisePullRequest(response, REPO)).toThrow();
  });
});

describe('reading', () => {
  test('the comments come back with their author association', () => {
    const { exec, calls } = answering(text.comments);
    const comments = readComments(exec, REPO, NUMBER);
    expect(comments).toHaveLength(5);
    expect(comments[3].authorAssociation).toBe('NONE');
    expect(calls[0].args).toContain('--paginate');
  });

  test('the statuses are those of the exact commit, each with who posted it', () => {
    const { exec, calls } = answering(text.statuses);
    expect(readStatuses(exec, REPO, SHA)).toEqual(recorded.statuses());
    expect(calls[0].args).toEqual([
      'api',
      '--paginate',
      `repos/${REPO}/commits/${SHA}/statuses?per_page=100`,
      '--jq',
      '.[] | {context, state, target_url, creator: .creator.login, created_at}',
    ]);
  });

  test('a commit without statuses gives an empty list', () => {
    const { exec } = answering('');
    expect(readStatuses(exec, REPO, SHA)).toEqual([]);
  });
});

describe('writing', () => {
  test('a status goes to the commit, under the context cross-model-review', () => {
    const { exec, calls } = answering('{}');
    postStatus(exec, REPO, SHA, { state: 'failure', description: 'Verdict: fail.' });
    expect(calls[0].args).toEqual([
      'api',
      '--method',
      'POST',
      `repos/${REPO}/statuses/${SHA}`,
      '-f',
      'state=failure',
      '-f',
      'context=cross-model-review',
      '-f',
      'description=Verdict: fail.',
    ]);
  });

  test('a comment is sent as JSON on standard input and its URL comes back', () => {
    const { exec, calls } = answering('{"html_url":"https://example.invalid/comment"}');
    expect(postComment(exec, REPO, NUMBER, 'a body with `backticks` and "quotes"')).toBe(
      'https://example.invalid/comment',
    );
    expect(calls[0].args).toEqual([
      'api',
      '--method',
      'POST',
      `repos/${REPO}/issues/${NUMBER}/comments`,
      '--input',
      '-',
    ]);
    expect(JSON.parse(calls[0].options.input)).toEqual({
      body: 'a body with `backticks` and "quotes"',
    });
  });
});
