import { describe, expect, test } from 'vitest';
import { readReport, summarize } from './junit-summary.mjs';

const REPORT = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="4" failures="1" errors="0" time="2.345">
    <testsuite name="lib/a.test.ts" tests="4" failures="1" errors="0" skipped="1" time="2.1">
        <testcase classname="lib/a.test.ts" name="adds &amp; keeps" time="0.01">
        </testcase>
        <testcase classname="lib/a.test.ts" name="refuses &lt;script&gt;" time="0.02">
            <failure message="expected 1 to be 2" type="AssertionError">trace</failure>
        </testcase>
        <testcase classname="lib/a.test.ts" name="later" time="0">
            <skipped/>
        </testcase>
        <testcase classname="lib/a.test.ts" name="short" time="0.001"/>
    </testsuite>
</testsuites>
`;

describe('readReport', () => {
  test('counts every test case, and names the failed ones with their file', () => {
    expect(readReport(REPORT)).toEqual({
      total: 4,
      passed: 2,
      failed: ['lib/a.test.ts > refuses <script>'],
      skipped: 1,
      seconds: 2.345,
    });
  });

  test('reads an empty report as no tests, with no time', () => {
    expect(readReport('<testsuites></testsuites>')).toEqual({
      total: 0,
      passed: 0,
      failed: [],
      skipped: 0,
      seconds: null,
    });
  });
});

describe('summarize', () => {
  test('writes the counts as a table, and lists what failed', () => {
    expect(summarize(readReport(REPORT), 'Unit tests')).toBe(
      [
        '### Unit tests',
        '',
        '| Tests | Passed | Failed | Skipped | Time |',
        '| ----: | -----: | -----: | ------: | ---: |',
        '| 4 | 2 | 1 | 1 | 2.3 s |',
        '',
        'Failed:',
        '',
        '- lib/a.test.ts > refuses <script>',
        '',
      ].join('\n'),
    );
  });

  test('lists no more than 20 failures, and counts the rest', () => {
    const failed = Array.from({ length: 23 }, (_, i) => `t${i}`);
    const text = summarize({ total: 23, passed: 0, failed, skipped: 0, seconds: 1 }, 'T');
    expect(text).toContain('- t19\n');
    expect(text).not.toContain('- t20\n');
    expect(text).toContain('- and 3 more\n');
  });
});
