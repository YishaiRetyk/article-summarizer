#!/usr/bin/env node
// Issue 25, criterion 5: the second reviewer's real run on the review pack of an open pull
// request, with nothing posted.
//
//   node proof/25/dry-run.mjs <pull request number> <output directory>
//
// It runs the review script's own review() with --reviewer gemini. Every command runs for real,
// git, gh reads, vercel reads and agy, except these, which are caught here and never run:
// - any gh command that would write (a POST, PATCH, PUT or DELETE, or a GraphQL mutation): the
//   verdict comment and each status are written to the output directory instead;
// - the check that review/ is the same as on origin/main, since this runs from the branch that
//   adds the second reviewer. The reviewer's instructions, the schema and the rules are read from
//   origin/main all the same.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExec } from '../../review/lib/exec.mjs';
import { review } from '../../review/lib/review.mjs';

const [number, out] = process.argv.slice(2);
if (!/^[1-9]\d*$/.test(number ?? '') || !out) {
  console.error('Usage: node proof/25/dry-run.mjs <pull request number> <output directory>');
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const real = createExec(root);
const WRITES = /^(POST|PATCH|PUT|DELETE)$/i;
const caught = [];
const lines = [];
const say = (line) => {
  lines.push(line);
  console.log(line);
};

function exec(command, args, options = {}) {
  const writes =
    command === 'gh' &&
    (args.some((arg) => WRITES.test(arg)) ||
      args.some((arg) => /\bmutation\b/.test(arg)) ||
      ['pr', 'issue', 'release', 'workflow', 'run'].includes(args[0]));
  if (writes) {
    const body = options.input ?? null;
    caught.push({ command, args, body });
    say(`NOT RUN (dry run): ${command} ${args.join(' ')}`);
    if (body !== null) {
      writeFileSync(join(out, 'would-be-comment.md'), JSON.parse(body).body);
      return JSON.stringify({ html_url: 'dry-run: no comment was posted' });
    }
    return '{}';
  }
  if (command === 'git' && args.join(' ').endsWith('diff --quiet origin/main -- review')) {
    say('NOT RUN (dry run): the check that review/ is as on origin/main.');
    return '';
  }
  if (command === 'agy') {
    say(`Command: agy ${args.map((arg) => (/[\s"{]/.test(arg) ? `'${arg}'` : arg)).join(' ')}`);
    const started = Date.now();
    try {
      const output = real(command, args, options);
      writeFileSync(join(out, 'agy-output.ndjson'), output);
      return output;
    } finally {
      say(`agy ran for ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    }
  }
  return real(command, args, options);
}

const code = await review({
  number: Number(number),
  reviewer: 'gemini',
  env: process.env,
  exec,
  root,
  log: say,
  warn: (line) => say(`warning: ${line}`),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
});
say(`review() returned ${code}. Commands caught and not run: ${caught.length}.`);
writeFileSync(join(out, 'run.log'), `${lines.join('\n')}\n`);
writeFileSync(join(out, 'caught.json'), `${JSON.stringify(caught, null, 2)}\n`);
