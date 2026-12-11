#!/usr/bin/env node
// The review script (spec 13.4). The orchestrator calls it and never types a result.
//
//   node review/run.mjs <pull request number> [--bootstrap]
//
// Run it from a checkout of main, so that a pull request cannot change the script that judges
// it. It refuses a pull request that holds a private term (when PRIVATE_TERMS_FILE names a
// denylist), checks gate rules 5 and 6, runs the reviewer read-only in a temporary checkout of
// the pull request's head, posts the verdict unedited as a comment, and sets the
// `cross-model-review` status on the exact commit reviewed. Any error once that commit is known
// sets a failing status.
//
// The reviewer's instructions and the verdict schema are read from origin/main. --bootstrap
// reads them from the working tree instead. That flag exists only for the pull request that adds
// the gate, which has nothing on main to read; the script refuses it once main has the gate.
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
