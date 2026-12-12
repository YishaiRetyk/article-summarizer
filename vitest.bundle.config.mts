// The bundle test (issue #5 criterion 10): builds the app with marker values in every server
// variable and searches what the browser can be sent. It has its own config because it builds the
// app; `npm test` runs it after the unit tests, so the `ci` job runs it too.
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
