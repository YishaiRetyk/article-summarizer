import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { readAnalyticsConfig, readServerConfig } from './env';

const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SECRET_KEY: 'test-secret',
  GEMINI_API_KEY: 'test-gemini',
  DAILY_REQUEST_CAP: '20',
  IP_HASH_SECRET: 'test-hmac',
};

describe('The server environment', () => {
  test('reads every variable, with the provider and model defaults', () => {
    expect(readServerConfig(ENV)).toEqual({
      supabaseUrl: 'https://project.supabase.co',
      supabaseSecretKey: 'test-secret',
      llmProvider: 'gemini',
      llmModel: 'gemini-3.5-flash-lite',
      geminiApiKey: 'test-gemini',
      dailyRequestCap: 20,
      followUpDailyShare: null,
      ipHashSecret: 'test-hmac',
    });
  });

  test('FOLLOWUP_DAILY_SHARE is read as a whole number, 0 or more', () => {
    expect(readServerConfig({ ...ENV, FOLLOWUP_DAILY_SHARE: '8' })?.followUpDailyShare).toBe(8);
    expect(readServerConfig({ ...ENV, FOLLOWUP_DAILY_SHARE: '0' })?.followUpDailyShare).toBe(0);
  });

  test('a missing or malformed FOLLOWUP_DAILY_SHARE leaves the summary route alone', () => {
    // Only the follow-up route needs it; it fails closed on null (service_unavailable).
    for (const share of [undefined, ' ', '-1', 'eight', '1.5']) {
      const config = readServerConfig({ ...ENV, FOLLOWUP_DAILY_SHARE: share });
      expect(config?.dailyRequestCap, String(share)).toBe(20);
      expect(config?.followUpDailyShare, String(share)).toBeNull();
    }
  });

  test('takes LLM_PROVIDER and LLM_MODEL when set', () => {
    expect(readServerConfig({ ...ENV, LLM_PROVIDER: 'gemini', LLM_MODEL: 'other' })).toMatchObject({
      llmProvider: 'gemini',
      llmModel: 'other',
    });
  });

  test('DAILY_REQUEST_CAP=0 is a valid cap: the kill switch', () => {
    expect(readServerConfig({ ...ENV, DAILY_REQUEST_CAP: '0' })?.dailyRequestCap).toBe(0);
  });

  test('a missing or malformed server variable fails closed (null)', () => {
    for (const name of Object.keys(ENV)) {
      expect(readServerConfig({ ...ENV, [name]: undefined }), name).toBeNull();
      expect(readServerConfig({ ...ENV, [name]: ' ' }), name).toBeNull();
    }
    for (const cap of ['-1', 'twenty', '1.5', '']) {
      expect(readServerConfig({ ...ENV, DAILY_REQUEST_CAP: cap })).toBeNull();
    }
    expect(readServerConfig({ ...ENV, LLM_PROVIDER: 'nobody' })).toBeNull();
    expect(readServerConfig({ ...ENV, NEXT_PUBLIC_SUPABASE_URL: 'not a url' })).toBeNull();
  });
});

describe('The analytics environment (spec 10.5)', () => {
  test('the token, the host and Vercel environment, all optional', () => {
    expect(
      readAnalyticsConfig({
        NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: ' phc_test ',
        NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com',
        NEXT_PUBLIC_VERCEL_ENV: 'preview',
      }),
    ).toEqual({ token: 'phc_test', host: 'https://eu.i.posthog.com', environment: 'preview' });
  });

  test('no token: nothing to send; no Vercel environment: a local run, development', () => {
    expect(readAnalyticsConfig({})).toEqual({
      token: undefined,
      host: undefined,
      environment: 'development',
    });
  });

  test('a local run sends nothing unless opted in', () => {
    const local = { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_test' };
    expect(readAnalyticsConfig(local).token).toBeUndefined();
    expect(readAnalyticsConfig({ ...local, NEXT_PUBLIC_POSTHOG_IN_DEVELOPMENT: '1' }).token).toBe(
      'phc_test',
    );
  });

  test("the server's own VERCEL_ENV is read when the public one is not exposed", () => {
    expect(readAnalyticsConfig({ VERCEL_ENV: 'production' }).environment).toBe('production');
  });
});
