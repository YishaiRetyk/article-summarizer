// What the script asks of git. Every command names its commits by id, so what the script reads
// is exactly the commit that gets the status, whatever the pull request points at a moment later.

const COMMIT = /^[0-9a-f]{40}$/;

function commits(...ids) {
  for (const id of ids) {
    if (!COMMIT.test(id)) throw new Error('Not a commit id.');
  }
  return ids;
}

// The head commit of a pull request and the repository's name, asked of git and not of GitHub's
// API: the second route to them when the first one fails.
export function headOfPullRequest(exec, number) {
  const output = exec('git', ['ls-remote', 'origin', `refs/pull/${number}/head`]);
  const [id] = output.trim().split(/\s+/);
  return commits(id)[0];
}

export function repositoryOfOrigin(exec) {
  const url = exec('git', ['remote', 'get-url', 'origin']).trim();
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url);
  if (!match) throw new Error('The origin is not a GitHub repository.');
  return `${match[1]}/${match[2]}`;
}

export function fetchCommits(exec, ...ids) {
  exec('git', ['fetch', '--quiet', 'origin', ...commits(...ids)]);
}

// The diff of a pull request: from the merge base of its base to its head. Every file is read as
// text, so an attribute that marks a file as binary cannot hide its lines, and nothing in the
// user's git configuration changes the shape of the output.
export function readDiff(exec, base, head) {
  commits(base, head);
  return exec('git', [
    '-c',
    'core.quotePath=true',
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--text',
    '--find-renames',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    `${base}...${head}`,
  ]);
}

// Every file that a commit after `commit`, up to `head`, touched: a change that was made and
// then undone counts, and so does what a merge brought in.
export function filesTouchedSince(exec, directory, commit, head) {
  const output = exec('git', [
    '-C',
    directory,
    'log',
    '-m',
    '--name-only',
    '-z',
    '--pretty=format:',
    `${commit}..${head}`,
  ]);
  return [...new Set(output.split(/[\0\n]/).filter((name) => name !== ''))].sort();
}

export function isAncestor(exec, directory, commit, head) {
  try {
    exec('git', ['-C', directory, 'merge-base', '--is-ancestor', commit, head], { quiet: true });
    return true;
  } catch {
    return false;
  }
}

// A detached worktree of one commit, for the reviewer to run in.
export function addWorktree(exec, directory, commit) {
  exec('git', ['worktree', 'add', '--quiet', '--detach', directory, ...commits(commit)]);
  if (exec('git', ['-C', directory, 'rev-parse', 'HEAD']).trim() !== commit) {
    throw new Error('The checkout is not at the head of the pull request.');
  }
}

export function removeWorktree(exec, directory) {
  exec('git', ['worktree', 'remove', '--force', directory], { quiet: true });
}
