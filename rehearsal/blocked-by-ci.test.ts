// The rehearsal of the gate (spec 13.4, issue #2). This test fails on purpose: it shows that a
// failing test turns the `ci` check red, and that a red `ci` keeps the pull request from merging.
// A later commit of the rehearsal removes this file.
import { expect, test } from 'vitest';

test('rehearsal: this test fails on purpose', () => {
  expect('a failing test merges').toBe('a failing test blocks the merge');
});
