import { describe, expect, test } from 'vitest';
import { REPO, recorded, text } from './fixtures.mjs';
import {
  normalisePullRequest,
  postComment,
  postStatus,
  readChangedFiles,
  readComments,
  readStatuses,
} from './github.mjs';

const SHA = 'e32226e3fb3f3c3597a1ea49d8c8e5e856662aea';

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
      number: 2,
      headSha: SHA,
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

  test('throws when the head commit is not a full commit id', () => {
    const response = recorded.pullRequest();
    response.data.repository.pullRequest.headRefOid = 'e32226e';
    expect(() => normalisePullRequest(response, REPO)).toThrow();
  });
});

describe('reading', () => {
  test('the changed files include the old name of a renamed file, each name once', () => {
    const output = `${text.files}${JSON.stringify({ filename: 'app/new.mjs', previous_filename: 'review/old.mjs' })}\n`;
    const { exec, calls } = answering(output);
    expect(readChangedFiles(exec, REPO, 2)).toEqual([
      'app/globals.css',
      'app/layout.tsx',
      'app/page.test.tsx',
      'app/page.tsx',
      'app/new.mjs',
      'review/old.mjs',
    ]);
    expect(calls[0].args).toContain('--paginate');
    expect(calls[0].args).toContain(`repos/${REPO}/pulls/2/files?per_page=100`);
  });

  test('the comments come back with their author association', () => {
    const { exec, calls } = answering(text.comments);
    const comments = readComments(exec, REPO, 2);
    expect(comments).toHaveLength(5);
    expect(comments[3].authorAssociation).toBe('NONE');
    expect(calls[0].args).toContain('--paginate');
  });

  test('the statuses are those of the exact commit', () => {
    const { exec, calls } = answering(text.statuses);
    expect(readStatuses(exec, REPO, SHA)).toEqual(recorded.statuses());
    expect(calls[0].args).toEqual(['api', `repos/${REPO}/commits/${SHA}/status?per_page=100`]);
  });

  test('a response without statuses is an error, not an empty list', () => {
    const { exec } = answering('{"message":"Not Found"}');
    expect(() => readStatuses(exec, REPO, SHA)).toThrow();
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
    expect(postComment(exec, REPO, 2, 'a body with `backticks` and "quotes"')).toBe(
      'https://example.invalid/comment',
    );
    expect(calls[0].args).toEqual([
      'api',
      '--method',
      'POST',
      `repos/${REPO}/issues/2/comments`,
      '--input',
      '-',
    ]);
    expect(JSON.parse(calls[0].options.input)).toEqual({
      body: 'a body with `backticks` and "quotes"',
    });
  });
});
