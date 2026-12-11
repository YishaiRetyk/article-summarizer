#!/usr/bin/env node
// Exits non-zero unless AGENTS.md is a byte copy of CLAUDE.md: two regular files with the same
// bytes. A symbolic link is refused, since git would store the link and not a copy.
//
//   node scripts/check-agents-md.mjs [directory]            the two files on disk
//   node scripts/check-agents-md.mjs --committed [directory] the two files as the checked-out
//                                                            commit stores them (CI runs this)
//   node scripts/check-agents-md.mjs --staged [directory]    the two files as they are staged
//                                                            (the pre-commit hook runs this)
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const NAMES = ['CLAUDE.md', 'AGENTS.md'];

// Each side is null (missing), { regular: false } or { regular: true, same } where `same` is
// equal for two files exactly when their bytes are.
function compare([claude, agents]) {
  for (const [name, file] of [
    ['CLAUDE.md', claude],
    ['AGENTS.md', agents],
  ]) {
    if (file === null) return { ok: false, message: `Cannot read ${name}.` };
    if (!file.regular) {
      return {
        ok: false,
        message: `${name} is not a regular file. It must be a file, not a link.`,
      };
    }
  }
  if (claude.same !== agents.same) {
    return { ok: false, message: 'AGENTS.md differs from CLAUDE.md. Run: cp CLAUDE.md AGENTS.md' };
  }
  return { ok: true, message: 'AGENTS.md is a byte copy of CLAUDE.md.' };
}

export function checkAgentsMd(directory) {
  const onDisk = (name) => {
    try {
      const path = join(directory, name);
      if (!lstatSync(path).isFile()) return { regular: false };
      return { regular: true, same: readFileSync(path).toString('base64') };
    } catch {
      return null;
    }
  };
  return compare(NAMES.map(onDisk));
}

// What git stores for the two names: the mode says whether it is a regular file, and the object
// id is the same for two files exactly when their bytes are.
function stored(directory, command, pattern) {
  let listing = '';
  try {
    listing = execFileSync('git', ['-C', directory, ...command, '--', ...NAMES], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    // not a repository, or no commit yet: both stay missing
  }
  const entry = (name) => {
    const line = listing.split('\n').find((candidate) => candidate.endsWith(`\t${name}`));
    const match = line ? pattern.exec(line) : null;
    if (!match) return null;
    return { regular: match[1] === '100644' || match[1] === '100755', same: match[2] };
  };
  return compare(NAMES.map(entry));
}

export const checkCommittedAgentsMd = (directory) =>
  stored(directory, ['ls-tree', 'HEAD'], /^(\d{6}) blob ([0-9a-f]+)\t/);

export const checkStagedAgentsMd = (directory) =>
  stored(directory, ['ls-files', '--stage'], /^(\d{6}) ([0-9a-f]+) 0\t/);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const directory = args.find((arg) => !arg.startsWith('--')) ?? process.cwd();
  const check = args.includes('--committed')
    ? checkCommittedAgentsMd
    : args.includes('--staged')
      ? checkStagedAgentsMd
      : checkAgentsMd;
  const result = check(directory);
  (result.ok ? console.log : console.error)(result.message);
  process.exit(result.ok ? 0 : 1);
}
