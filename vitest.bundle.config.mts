// The bundle test (issue #5 criterion 10): builds the app with marker values in every server
// variable and searches what the browser can be sent. A build takes about a minute, so it is not
// part of `npm test` and CI does not run it.
//   npm run test:bundle
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/bundle/**/*.bundle.ts'],
    testTimeout: 30_000,
    hookTimeout: 600_000,
  },
});
