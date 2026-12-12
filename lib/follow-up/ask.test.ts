import { describe, expect, test, vi } from 'vitest';
import { askQuestion, ASK_SENTENCES, questionCharacters, withinQuestionLimit } from './ask';

const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const signal = () => new AbortController().signal;
const ID = '00000000-0000-4000-8000-000000000001';

describe('The question the page sends (spec 7)', () => {
  test('one POST of JSON { summaryId, question } to /api/follow-up, with the signal', async () => {
    const fetchImpl = answer(200, {
      answer: { text: 'Yes.', answered: true, language: 'en' },
      requestId: 'r',
    });
    const s = signal();
    await askQuestion({ summaryId: ID, question: ' Why? ' }, s, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith('/api/follow-up', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ summaryId: ID, question: ' Why? ' }),
      signal: s,
    });
  });

  test('an answer, and "not answered"', async () => {
    const answered = await askQuestion(
      { summaryId: ID, question: 'Q' },
      signal(),
      answer(200, { answer: { text: 'תשובה.', answered: true, language: 'he' }, requestId: 'r' }),
    );
    expect(answered).toEqual({ kind: 'answered', text: 'תשובה.', language: 'he' });
    const none = await askQuestion(
      { summaryId: ID, question: 'Q' },
      signal(),
      answer(200, { answer: { text: '', answered: false, language: 'en' }, requestId: 'r' }),
    );
    expect(none).toEqual({ kind: 'not_answered', language: 'en' });
  });

  test('a failure gives the sentence of spec 7.3, with N worked out', async () => {
    const result = await askQuestion(
      { summaryId: ID, question: 'Q' },
      signal(),
      answer(429, {
        error: { code: 'rate_limited', message: 'x', requestId: 'r', retryAfterSeconds: 61 },
      }),
    );
    expect(result).toEqual({
      kind: 'failure',
      code: 'rate_limited',
      message: 'You can ask 20 questions an hour. Try again in 2 minutes.',
    });
  });

  test('an unknown code, a sentence the page does not show, or a malformed 200 is "Something went wrong."', async () => {
    for (const [status, body] of [
      [500, { error: { code: 'nope', message: 'x', requestId: 'r' } }],
      [403, { error: { code: 'forbidden_origin', message: '', requestId: 'r' } }],
      [200, { answer: { text: 'x', answered: 'yes', language: 'en' } }],
      [200, { answer: { text: 'x', answered: true, language: 'english' } }],
      [502, 'not json'],
    ] as const) {
      const result = await askQuestion(
        { summaryId: ID, question: 'Q' },
        signal(),
        answer(status, body),
      );
      expect(result, JSON.stringify(body)).toMatchObject({
        kind: 'failure',
        message: 'Something went wrong. Try again.',
      });
    }
  });

  test('no connection, and the page giving up', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch;
    expect(await askQuestion({ summaryId: ID, question: 'Q' }, signal(), offline)).toEqual({
      kind: 'offline',
    });
    const controller = new AbortController();
    controller.abort();
    expect(await askQuestion({ summaryId: ID, question: 'Q' }, controller.signal, offline)).toEqual(
      {
        kind: 'aborted',
      },
    );
  });

  test("the page's own sentences (spec 11.4, 11.5)", () => {
    expect(ASK_SENTENCES).toEqual({
      waiting: 'Finding the answer in the article…',
      slow: 'Still looking…',
      ready: 'Answer ready.',
      notAnswered: "The article doesn't answer that.",
      gaveUp: 'No answer after 40 seconds. Try again.',
      offline: "Couldn't reach the server. Check your connection and try again.",
      empty: 'Ask one question of up to 300 characters.',
    });
  });
});

describe('The question counted as the server counts it (spec 7.1 step 2)', () => {
  test('code points after NFC: an emoji is one, a decomposed letter is one', () => {
    expect(questionCharacters('😀😀')).toBe(2);
    expect(questionCharacters('e\u0301')).toBe(1);
  });

  test('within the limit a value is kept as typed; over it, the first characters of its NFC form', () => {
    expect(withinQuestionLimit('e\u0301'.repeat(3), 3)).toBe('e\u0301'.repeat(3));
    expect(withinQuestionLimit('e\u0301'.repeat(4), 3)).toBe('é'.repeat(3));
    expect(withinQuestionLimit('😀'.repeat(4), 3)).toBe('😀'.repeat(3));
  });
});

describe('Issue #8: followup_submitted before the POST, and the ids in its body (spec 10.1, 10.3)', () => {
  test('the event comes immediately before the POST, with nothing of the question', async () => {
    const order: string[] = [];
    const analytics = {
      capture: vi.fn((name: string) => void order.push(`event:${name}`)),
      ids: () => ({
        distinctId: '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d',
        sessionId: '019b1f2e-4444-7a5b-8c6d-7e8f9a0b1c2d',
        isProof: true as const,
      }),
    };
    const fetchImpl = vi.fn(async () => {
      order.push('POST');
      return new Response(
        JSON.stringify({
          answer: { text: 'Yes.', answered: true, language: 'en' },
          requestId: 'r',
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    await askQuestion({ summaryId: ID, question: 'Why?' }, signal(), fetchImpl, analytics);
    expect(order).toEqual(['event:followup_submitted', 'POST']);
    expect(analytics.capture).toHaveBeenCalledWith('followup_submitted', {});
    expect(JSON.parse(String(vi.mocked(fetchImpl).mock.calls[0][1]!.body))).toEqual({
      summaryId: ID,
      question: 'Why?',
      distinctId: '019b1f2e-3c4d-7a5b-8c6d-7e8f9a0b1c2d',
      sessionId: '019b1f2e-4444-7a5b-8c6d-7e8f9a0b1c2d',
      isProof: true,
    });
  });
});
