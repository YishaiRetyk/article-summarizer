// The access test (spec 15, issue #3 criterion 2): run against a real Supabase project with the
// publishable key only, so it is not part of `npm test` and CI never runs it.
//   npm run test:access
// It reads NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY from the environment,
// or from .env.local when that file exists; a value already in the environment wins.
import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/access/**/*.access.ts'],
    testTimeout: 20_000,
  },
});
