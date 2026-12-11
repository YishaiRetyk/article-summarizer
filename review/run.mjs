#!/usr/bin/env node
// The review script (spec 13.4). The orchestrator calls it and never types a result.
//
//   node review/run.mjs <pull request number> [--bootstrap]
//
// Run it from a checkout of main, so that a pull request cannot change the script that judges
// it. What it does, in order:
//
//   1. Reads the pull request with gh, and sets `cross-model-review` to pending on its head
//      commit. From here on, any error sets a failing status on that commit.
//   2. Reads the diff with git, from the base to that head by their commit ids, and refuses,
//      without reviewing, a pull request whose added lines or changed file names hold a private
//      term. PRIVATE_TERMS_FILE names the denylist: one term per line, case ignored; a line
//      that starts with # is a comment, and \#term is a term that starts with #. With the
//      variable unset it says that the check was skipped.
//   3. Runs the reviewer read-only in a temporary checkout of the head commit, at high
//      reasoning effort, with the user's Codex configuration ignored. The reviewer cannot open
//      a file there, so the review pack is all it sees: the reviewer's instructions, the project
//      rules, the context pack, the text of every spec section the context pack names, the
//      issue's criteria, the rulings so far, the changed files, the proof and the diff. The pack
//      is fed on standard input from a file. The generated lockfile is named in it, with its
//      line counts, and not included.
//   4. Posts the verdict unedited as a comment.
//   5. Sets `cross-model-review` on the commit reviewed. It passes only when the verdict is
//      `pass`, no finding is blocking, every criterion of the issue is met with its evidence
//      accepted, the pull request comes from the repo itself and closes exactly one issue,
//      Vercel's own status says the preview for the commit built, every spec section the
//      context pack names exists, nothing but the lockfile was left out of the pack, and no
//      gate file is changed. Every pull request is reviewed, also one that changes a gate file
//      or fails a rule: only its status says so.
//
// The reviewer's instructions, the verdict schema and the project rules shown to the reviewer
// (AGENTS.md) are read from origin/main. --bootstrap reads them from the working tree instead.
// That flag exists only for the pull request that adds the gate, which has nothing on main to
// read; the script refuses it once main has the gate.
//
// Exit codes: 0, a passing status was set; 1, a failing status was set; 2, the script stopped on
// an error (and set a failing status if it knew the commit).

import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createExec } from './lib/exec.mjs';
import { EXIT, review } from './lib/review.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const numbers = args.filter((arg) => /^[1-9]\d*$/.test(arg));
const flags = args.filter((arg) => arg.startsWith('--'));

if (
  numbers.length !== 1 ||
  flags.some((flag) => flag !== '--bootstrap') ||
  numbers.length + flags.length !== args.length
) {
  console.error('Usage: node review/run.mjs <pull request number> [--bootstrap]');
  process.exit(EXIT.error);
}

try {
  process.exitCode = await review({
    number: Number(numbers[0]),
    bootstrap: flags.includes('--bootstrap'),
    env: process.env,
    exec: createExec(root),
    root,
    log: (line) => console.log(line),
    warn: (line) => console.error(line),
    sleep,
  });
} catch (error) {
  // Nothing was posted: the pull request or its head commit could not be read.
  console.error(String(error?.stack ?? error));
  process.exitCode = EXIT.error;
}
