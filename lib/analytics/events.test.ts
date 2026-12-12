import { describe, expect, test } from 'vitest';
import { buildEvent, environmentFrom, EVENT_NAMES, propertyNames } from './events';

describe('The events of spec 10.1', () => {
  test('ten custom events, by their exact names', () => {
    expect([...EVENT_NAMES]).toEqual([
      'summary_submitted',
      'summary_request_success',
      'summary_request_failure',
      'gemini_summary_success',
      'gemini_summary_failure',
      'followup_submitted',
      'followup_request_success',
      'followup_request_failure',
      'gemini_followup_success',
      'gemini_followup_failure',
    ]);
  });
});

const COMMON = ['environment', 'is_proof'];
const SERVER = [...COMMON, 'request_id', 'has_browser_id'];
const DURATIONS = [
  'duration_ms',
  'lookup_ms',
  'limits_ms',
  'fetch_ms',
  'extract_ms',
  'llm_ms',
  'save_ms',
];
const SUMMARY_TERMINAL = [
  ...SERVER,
  'outcome_code',
  'http_status',
  'url_host',
  'upstream_status',
  'provider',
  'model',
  'attempts',
  'truncated',
  'extracted_chars',
  'has_steer',
  'steer_applied',
  'text_reused',
  ...DURATIONS,
];
const ATTEMPT = [
  ...COMMON,
  'request_id',
  'has_browser_id',
  'provider',
  'model',
  'attempt',
  'success',
  'duration_ms',
  'truncated',
  'input_tokens',
  'output_tokens',
];
const FOLLOWUP_TERMINAL = [
  ...SERVER,
  'outcome_code',
  'http_status',
  'attempts',
  'truncated',
  'duration_ms',
  'limits_ms',
  'lookup_ms',
  'llm_ms',
  'provider',
  'model',
];

describe('The properties of spec 10.2, from one schema', () => {
  test.each([
    ['summary_submitted', [...COMMON, 'has_steer'], []],
    ['followup_submitted', COMMON, []],
    ['summary_request_success', [...SUMMARY_TERMINAL, 'cached'], ['$session_id']],
    ['summary_request_failure', SUMMARY_TERMINAL, ['$session_id', 'error_class']],
    ['gemini_summary_success', [...ATTEMPT, 'has_steer'], ['$session_id']],
    ['gemini_summary_failure', [...ATTEMPT, 'error_kind', 'has_steer'], ['$session_id']],
    ['followup_request_success', FOLLOWUP_TERMINAL, ['$session_id']],
    ['followup_request_failure', FOLLOWUP_TERMINAL, ['$session_id']],
    ['gemini_followup_success', ATTEMPT, ['$session_id']],
    ['gemini_followup_failure', [...ATTEMPT, 'error_kind'], ['$session_id']],
  ] as const)('%s', (name, always, sometimes) => {
    const names = propertyNames(name);
    expect([...names.always].sort()).toEqual([...always].sort());
    expect([...names.sometimes].sort()).toEqual([...sometimes].sort());
  });

  test('no event has a property for the URL beyond its host, the steer, the summary or its id', () => {
    for (const name of EVENT_NAMES) {
      const { always, sometimes } = propertyNames(name);
      for (const key of [...always, ...sometimes]) {
        expect(key).not.toMatch(
          /^(url|path|query|steer|steer_key|summary|summary_id|id|question|answer|text|title|message|stack|ip)$/,
        );
      }
    }
  });
});

describe('The one allowlisted builder', () => {
  test('a property the schema does not name never reaches the event', () => {
    const event = buildEvent('summary_submitted', {
      environment: 'preview',
      is_proof: true,
      has_steer: false,
      url: 'https://news.example.com/private/path?q=1',
      steer: 'for a beginner',
      $current_url: 'https://news.example.com/private',
    } as never);
    expect(event).toEqual({
      event: 'summary_submitted',
      properties: { environment: 'preview', is_proof: true, has_steer: false },
    });
  });

  test('a value of the wrong shape is sent as null, never as given', () => {
    const { properties } = buildEvent('summary_request_failure', {
      environment: 'staging',
      is_proof: 'yes',
      request_id: 'not-a-uuid',
      has_browser_id: 1,
      outcome_code: 'The summary said: falling prices',
      http_status: 451.5,
      url_host: 'news.example.com/private/path',
      upstream_status: -1,
      provider: 'gemini adapter with spaces',
      model: 'gemini-3.5-flash-lite',
      attempts: 0,
      truncated: null,
      extracted_chars: null,
      has_steer: false,
      steer_applied: false,
      text_reused: false,
      duration_ms: 12,
      lookup_ms: null,
      limits_ms: null,
      fetch_ms: null,
      extract_ms: null,
      llm_ms: null,
      save_ms: null,
      error_class: 'Error: https://news.example.com/private',
    } as never);
    expect(properties).toMatchObject({
      environment: null,
      is_proof: null,
      request_id: null,
      has_browser_id: null,
      outcome_code: null,
      http_status: null,
      url_host: null,
      upstream_status: null,
      provider: null,
      model: 'gemini-3.5-flash-lite',
      attempts: 0,
    });
    // An optional property of the wrong shape is left out rather than sent as null.
    expect(properties).not.toHaveProperty('error_class');
  });

  test('an optional property is there only when given; a required one is null when missing', () => {
    const base = {
      environment: 'production',
      is_proof: false,
      request_id: '0b5e3c1a-7f2d-4e8b-9a6c-1d2e3f4a5b6c',
      has_browser_id: true,
    } as const;
    const without = buildEvent('gemini_followup_success', base as never).properties;
    expect(without).not.toHaveProperty('$session_id');
    expect(without.provider).toBeNull();
    const withSession = buildEvent('gemini_followup_success', {
      ...base,
      $session_id: '019b1234-5678-7abc-8def-0123456789ab',
    } as never).properties;
    expect(withSession.$session_id).toBe('019b1234-5678-7abc-8def-0123456789ab');
  });
});

describe('environment, from Vercel', () => {
  test.each([
    ['production', 'production'],
    ['preview', 'preview'],
    ['development', 'development'],
    ['', 'development'],
    [undefined, 'development'],
    ['staging', 'development'],
  ])('%s is %s', (given, expected) => {
    expect(environmentFrom(given)).toBe(expected);
  });
});
