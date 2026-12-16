#!/usr/bin/env node
// Turns a JUnit report, as Vitest writes it, into a few lines of Markdown for the run's summary
// page: the counts, and the name of each test that failed. CI appends its output to
// $GITHUB_STEP_SUMMARY.
//
//   node scripts/ci/junit-summary.mjs <report.xml> <title>
//
// A missing report is said in the summary, not treated as an error: the test step's own exit
// code is what fails the job.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAX_FAILURES_LISTED = 20;

function decode(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function attribute(tag, name) {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? decode(match[1]) : null;
}

/** Counts the test cases of a JUnit report and names the ones that failed. */
export function readReport(xml) {
  const cases = [...xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)];
  const failed = [];
  let skipped = 0;
  for (const [, attributes, , body = ''] of cases) {
    if (/<(failure|error)\b/.test(body)) {
      const suite = attribute(attributes, 'classname');
      const name = attribute(attributes, 'name') ?? '(unnamed)';
      failed.push(suite ? `${suite} > ${name}` : name);
    } else if (/<skipped\b/.test(body)) {
      skipped += 1;
    }
  }
  const root = /<testsuites\b[^>]*>/.exec(xml)?.[0] ?? '';
  const time = attribute(root, 'time');
  const seconds = time === null ? NaN : Number(time);
  return {
    total: cases.length,
    passed: cases.length - failed.length - skipped,
    failed,
    skipped,
    seconds: Number.isFinite(seconds) ? seconds : null,
  };
}

/** The Markdown for one report, under the given title. */
export function summarize(report, title) {
  const time = report.seconds === null ? '' : `${report.seconds.toFixed(1)} s`;
  const lines = [
    `### ${title}`,
    '',
    '| Tests | Passed | Failed | Skipped | Time |',
    '| ----: | -----: | -----: | ------: | ---: |',
    `| ${report.total} | ${report.passed} | ${report.failed.length} | ${report.skipped} | ${time} |`,
  ];
  if (report.failed.length > 0) {
    lines.push('', 'Failed:', '');
    for (const name of report.failed.slice(0, MAX_FAILURES_LISTED)) {
      lines.push(`- ${name.replace(/[\r\n]+/g, ' ')}`);
    }
    const rest = report.failed.length - MAX_FAILURES_LISTED;
    if (rest > 0) lines.push(`- and ${rest} more`);
  }
  return `${lines.join('\n')}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [path, title = 'Tests'] = process.argv.slice(2);
  if (!path) {
    console.error('Usage: node scripts/ci/junit-summary.mjs <report.xml> <title>');
    process.exit(2);
  }
  if (!existsSync(path)) {
    process.stdout.write(`### ${title}\n\nNo report was written: see the job's log.\n`);
  } else {
    process.stdout.write(summarize(readReport(readFileSync(path, 'utf8')), title));
  }
}
