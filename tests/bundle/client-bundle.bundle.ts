// Criterion 10 of issue #5: no secret reaches the browser. The app is built with a marker value in
// every server variable, then every file the browser can be sent is searched for each server
// variable's name and its marker value. `npm test` runs it after the unit tests, so the `ci` job
// does too; it brings its own values and its own build, and needs no secret.
//   npm run test:bundle
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';

const ROOT = process.cwd();
const NEXT = join(ROOT, '.next');
const run = randomBytes(6).toString('hex');

/** Every server variable of .env.example, with a value no real one could have. */
const SERVER: Record<string, string> = {
  SUPABASE_SECRET_KEY: `sb_secret_bundlemarker${run}`,
  GEMINI_API_KEY: `bundle-marker-gemini-${run}`,
  // The build reads no server variable (the route is dynamic), so even the provider's name can be
  // a marker: no value here needs to be real.
  LLM_PROVIDER: `bundlemarkerprovider${run}`,
  LLM_MODEL: `bundle-marker-model-${run}`,
  DAILY_REQUEST_CAP: '73919',
  FOLLOWUP_DAILY_SHARE: '61837',
  IP_HASH_SECRET: `bundle-marker-hmac-${run}`,
  CRON_SECRET: `bundle-marker-cron-${run}`,
};
/** The browser's values: these must reach it, which shows the search can find a value at all. */
const PUBLIC: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: `https://bundlemarker${run}.supabase.co`,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: `sb_publishable_bundlemarker${run}`,
  // Issue #8: the PostHog project token and host are built into the analytics start.
  NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: `phc_bundlemarker${run}`,
  NEXT_PUBLIC_POSTHOG_HOST: `https://bundlemarker${run}.posthog.example`,
};

/** Every server variable's value is a marker of our own, so every one is searched. */
const SEARCHED_VALUES = Object.entries(SERVER);

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/**
 * What the browser can be sent: every file under .next/static (scripts, styles, fonts), and the
 * prerendered pages' HTML and RSC payloads. The route handlers' own server code is not sent.
 */
function clientFiles(): string[] {
  const statics = walk(join(NEXT, 'static'));
  const pages = walk(join(NEXT, 'server', 'app')).filter(
    (path) =>
      /\.(html|rsc|body|meta)$/.test(path) && !relative(NEXT, path).startsWith('server/app/api/'),
  );
  return [...statics, ...pages];
}

let files: { path: string; text: string }[] = [];

beforeAll(() => {
  const env = { ...process.env, ...SERVER, ...PUBLIC, NEXT_TELEMETRY_DISABLED: '1' };
  execFileSync('npx', ['next', 'build'], { cwd: ROOT, env, stdio: 'inherit' });
  files = clientFiles().map((path) => ({
    path: relative(ROOT, path),
    text: readFileSync(path, 'latin1'),
  }));
}, 600_000);

describe('Criterion 10: no secret reaches the browser bundle', () => {
  test('the client files were found: the scripts; the page itself is rendered per request', () => {
    expect(
      files.some((f) => f.path.startsWith('.next/static/chunks/') && f.path.endsWith('.js')),
    ).toBe(true);
    // Since issue #8 the page reads the visitor's country while rendering (spec 18 item 10), so
    // the build prerenders no HTML for it: what the browser is sent of it is the scripts above.
    expect(files.some((f) => f.path.endsWith('index.html'))).toBe(false);
    console.log(`searched ${files.length} client files`);
  });

  test('the public values do reach it, so a value in the bundle would be found', () => {
    for (const value of Object.values(PUBLIC)) {
      expect(
        files.some((f) => f.text.includes(value)),
        value,
      ).toBe(true);
    }
  });

  test.each(Object.keys(SERVER))('the name %s is in no client file', (name) => {
    expect(files.filter((f) => f.text.includes(name)).map((f) => f.path)).toEqual([]);
  });

  test.each(SEARCHED_VALUES)('the value of %s is in no client file', (_name, value) => {
    expect(files.filter((f) => f.text.includes(value)).map((f) => f.path)).toEqual([]);
  });
});
