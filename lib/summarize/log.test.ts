import { describe, expect, test } from 'vitest';
import { buildLogLine, type LogFields } from './log';

const fields: LogFields = {
  request_id: '00000000-0000-4000-a000-000000000001',
  outcome_code: 'created',
  status: 201,
  hit: false,
  url_host: 'news.example.com',
  upstream_status: 200,
  provider: 'gemini',
  model: 'gemini-3.5-flash-lite',
  attempts: 1,
  truncated: false,
  extracted_chars: 4_200,
  steer_sent: false,
  steer_applied: false,
  stored_text_reused: false,
  prune_failed: false,
  durations_ms: { door: 1, llm: 1_900 },
};

describe('The log line of spec 6.12', () => {
  test('is one JSON line with exactly the allowed fields', () => {
    const line = buildLogLine(fields);
    expect(line).not.toContain('\n');
    expect(JSON.parse(line)).toEqual(fields);
  });

  test('a field that is not allowed never reaches it', () => {
    const planted = {
      ...fields,
      url: 'https://news.example.com/secret-path?q=1',
      ip: '203.0.113.7',
      text: 'article text',
      durations_ms: { door: 1, secret: 5 },
    } as LogFields;
    const line = buildLogLine(planted);
    for (const word of ['secret-path', '203.0.113.7', 'article text', 'secret']) {
      expect(line).not.toContain(word);
    }
  });

  test('a field of the wrong shape is written as null, never as given', () => {
    const line = JSON.parse(
      buildLogLine({
        ...fields,
        url_host: 'news.example.com/secret-path?q=1',
        outcome_code: 'The summary text',
        provider: 'gemini key=abc',
        request_id: 'not a uuid',
        status: '201' as unknown as number,
      }),
    );
    expect(line).toMatchObject({
      url_host: null,
      outcome_code: null,
      provider: null,
      request_id: null,
      status: null,
    });
  });
});
