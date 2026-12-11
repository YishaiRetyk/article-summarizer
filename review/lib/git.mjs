// What the script asks of git. Every command names its commits by id, so what the script reads
// is exactly the commit that gets the status, whatever the pull request points at a moment later.

import { createHash } from 'node:crypto';

const COMMIT = /^[0-9a-f]{40}$/;

// Every git command of the script goes through here, with two settings forced on each.
//
// core.hooksPath=/dev/null: this repo keeps its hooks in .githooks (npm's prepare script points
// git there), and git looks for that directory in the worktree it works in. The worktree made
// for the reviewer holds the pull request's own files, so its post-checkout hook would run on
// this machine, outside the reviewer's sandbox. With no hooks directory, no hook runs.
//
// submodule.recurse=false: no command goes into a submodule that the pull request names, and
// none here passes --recurse-submodules.
//
// What else a pull request's files can make git do was checked. A .gitattributes file can name
// a filter, a diff driver or a merge driver, but each of those runs a command only when git's
// configuration defines it, and a tree cannot write configuration: only this machine's owner
// can. The diff is made with --no-ext-diff and --no-textconv all the same.
const HARDENED = ['-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false'];

export function git(exec, args, options) {
  return exec('git', [...HARDENED, ...args], options);
}

function commits(...ids) {
  for (const id of ids) {
    if (!COMMIT.test(id)) throw new Error('Not a commit id.');
  }
  return ids;
}

// The head commit of a pull request and the repository's name, asked of git and not of GitHub's
// API: the second route to them when the first one fails.
export function headOfPullRequest(exec, number) {
  const output = git(exec, ['ls-remote', 'origin', `refs/pull/${number}/head`]);
  const [id] = output.trim().split(/\s+/);
  return commits(id)[0];
}

export function repositoryOfOrigin(exec) {
  const url = git(exec, ['remote', 'get-url', 'origin']).trim();
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url);
  if (!match) throw new Error('The origin is not a GitHub repository.');
  return `${match[1]}/${match[2]}`;
}

export function fetchCommits(exec, ...ids) {
  git(exec, ['fetch', '--quiet', 'origin', ...commits(...ids)]);
}

// The diff of a pull request: from the merge base of its base to its head. Every file is read as
// text, so an attribute that marks a file as binary cannot hide its lines, and nothing in the
// user's git configuration changes the shape of the output.
export function readDiff(exec, base, head) {
  commits(base, head);
  return git(exec, [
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
  const output = git(exec, [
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
    git(exec, ['-C', directory, 'merge-base', '--is-ancestor', commit, head], { quiet: true });
    return true;
  } catch {
    return false;
  }
}

// The commit that a pull request's diff starts from.
export function mergeBase(exec, base, head) {
  const [id] = commits(git(exec, ['merge-base', ...commits(base, head)]).trim());
  return id;
}

// The size and the SHA-256 that a file had at a commit, or null when the commit has no such
// file. A deleted file that is not text is named in the pack by these.
export function measureAtCommit(exec, commit, path) {
  try {
    const bytes = git(exec, ['cat-file', 'blob', `${commits(commit)[0]}:${path}`], {
      bytes: true,
      quiet: true,
    });
    return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch {
    return null;
  }
}

// A detached worktree of one commit, for the reviewer to run in.
export function addWorktree(exec, directory, commit) {
  git(exec, ['worktree', 'add', '--quiet', '--detach', directory, ...commits(commit)]);
  if (git(exec, ['-C', directory, 'rev-parse', 'HEAD']).trim() !== commit) {
    throw new Error('The checkout is not at the head of the pull request.');
  }
}

export function removeWorktree(exec, directory) {
  git(exec, ['worktree', 'remove', '--force', directory], { quiet: true });
}
