#!/usr/bin/env node
// Exits non-zero unless AGENTS.md is a byte copy of CLAUDE.md.
//
//   node scripts/check-agents-md.mjs [directory]   the files as they are on disk (CI runs this)
//   node scripts/check-agents-md.mjs --staged      the files as they are staged for the commit
//                                                  (the pre-commit hook runs this)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

function compare(claude, agents) {
  if (claude === null || agents === null) {
    return { ok: false, message: `Cannot read ${claude === null ? 'CLAUDE.md' : 'AGENTS.md'}.` };
  }
  if (!claude.equals(agents)) {
    return { ok: false, message: 'AGENTS.md differs from CLAUDE.md. Run: cp CLAUDE.md AGENTS.md' };
  }
  return { ok: true, message: 'AGENTS.md is a byte copy of CLAUDE.md.' };
}

const orNull = (read) => {
  try {
    return read();
  } catch {
    return null;
  }
};

export function checkAgentsMd(directory) {
  const onDisk = (name) => orNull(() => readFileSync(join(directory, name)));
  return compare(onDisk('CLAUDE.md'), onDisk('AGENTS.md'));
}

// What `git commit` is about to record, which is not always what is on disk.
export function checkStagedAgentsMd(directory) {
  const staged = (name) =>
    orNull(() =>
      execFileSync('git', ['-C', directory, 'show', `:${name}`], {
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  return compare(staged('CLAUDE.md'), staged('AGENTS.md'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const directory = args.find((arg) => arg !== '--staged') ?? process.cwd();
  const result = args.includes('--staged')
    ? checkStagedAgentsMd(directory)
    : checkAgentsMd(directory);
  (result.ok ? console.log : console.error)(result.message);
  process.exit(result.ok ? 0 : 1);
}
