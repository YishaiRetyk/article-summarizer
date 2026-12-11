// The comments the script reads and writes on a pull request (spec 13.5).

export const VERDICT_PREFIX = '**Verdict**';
export const RULING_PREFIX = '**Ruling**';

// Anyone can comment on a public pull request. Only people with access to the repo can post a
// verdict or a ruling that the script counts; by convention all of them post under the human's
// login.
const TRUSTED = new Set(['OWNER', 'COLLABORATOR']);

const firstLine = (body) =>
  String(body ?? '')
    .trimStart()
    .split(/\r?\n/, 1)[0];
const counts = (comment, prefix) =>
  TRUSTED.has(comment?.authorAssociation) && firstLine(comment.body).startsWith(prefix);

// The round of a new verdict: one more than the number of verdicts already posted.
export function nextRound(comments) {
  return comments.filter((comment) => counts(comment, VERDICT_PREFIX)).length + 1;
}

// The rulings so far. They are passed to the reviewer as settled.
export function rulingsIn(comments) {
  return comments
    .filter((comment) => counts(comment, RULING_PREFIX))
    .map((comment) => String(comment.body).trim());
}

// A code fence longer than any run of backticks in the text, so the text cannot close it.
export function fenceFor(text) {
  const longest = Math.max(0, ...(String(text).match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

export function fenced(text, language = '') {
  const fence = fenceFor(text);
  return `${fence}${language}\n${text}${String(text).endsWith('\n') ? '' : '\n'}${fence}`;
}

// The verdict comment: one fixed first line, then the reviewer's output exactly as it wrote it.
export function verdictComment({ reviewer, round, sha, raw }) {
  const title = `${VERDICT_PREFIX} (reviewer: ${reviewer}, run by the orchestrator), round ${round}, commit ${sha}`;
  return `${title}\n\n${fenced(raw, 'json')}\n`;
}
