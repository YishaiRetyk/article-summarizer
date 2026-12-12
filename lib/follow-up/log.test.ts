import { describe, expect, test } from 'vitest';
import { buildFollowUpLogLine, type FollowUpLogFields } from './log';

const fields: FollowUpLogFields = {
  request_id: '00000000-0000-4000-b000-000000000001',
  outcome_code: 'answered',
  status: 200,
  provider: 'gemini',
  model: 'gemini-3.5-flash-lite',
  attempts: 1,
  truncated: false,
  durations_ms: { door: 1, limits: 20, load: 30, llm: 1_900 },
};

describe('The follow-up route log line', () => {
  test('is one JSON line with exactly the allowed fields', () => {
    const line = buildFollowUpLogLine(fields);
    expect(line).not.toContain('\n');
    expect(JSON.parse(line)).toEqual({ route: 'follow-up', ...fields });
  });

  test('a field that is not allowed never reaches it', () => {
    const planted = {
      ...fields,
      question: 'SentinelQuestion',
      answer: 'SentinelAnswer',
      summary_id: '00000000-0000-4000-8000-000000000042',
      durations_ms: { door: 1, secret: 5 },
    } as FollowUpLogFields;
    const line = buildFollowUpLogLine(planted);
    for (const word of ['SentinelQuestion', 'SentinelAnswer', '000000000042', 'secret']) {
      expect(line).not.toContain(word);
    }
  });

  test('a field of the wrong shape is written as null, never as given', () => {
    const line = JSON.parse(
      buildFollowUpLogLine({
        ...fields,
        outcome_code: 'Who built the wall?',
        request_id: '00000000-0000-4000-8000-000000000042 the summary id',
        provider: 'gemini answer=The council',
      }),
    );
    expect(line).toMatchObject({ outcome_code: null, request_id: null, provider: null });
  });
});
