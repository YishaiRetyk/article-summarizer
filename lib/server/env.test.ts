import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { readServerConfig } from './env';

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
      ipHashSecret: 'test-hmac',
    });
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
