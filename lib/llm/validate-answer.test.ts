import { describe, expect, test } from 'vitest';
import { validateAnswer } from './validate';

const ENGLISH_QUESTION = 'Who approved the budget?';
const HEBREW_QUESTION = 'מי אישר את התקציב?';

const answered = { language: 'en', answered: true, answer: 'The council approved it on Tuesday.' };
const notAnswered = { language: 'en', answered: false, answer: '' };

const check = (output: unknown, question = ENGLISH_QUESTION) => validateAnswer(output, question);

describe('Criterion 2: answer validation (spec 8.4)', () => {
  test('a valid answer passes, as an answered result that holds the answer', () => {
    expect(check(answered)).toEqual({
      ok: true,
      answer: { answered: true, language: 'en', text: answered.answer },
    });
  });

  test('a valid "not answered" passes, and its text is discarded', () => {
    expect(check(notAnswered)).toEqual({ ok: true, answer: { answered: false, language: 'en' } });
    // The model's text is discarded when answered is false (spec 7.1).
    expect(check({ ...notAnswered, answer: 'It does not say.' })).toEqual({
      ok: true,
      answer: { answered: false, language: 'en' },
    });
  });

  describe('a missing or an extra field is rejected', () => {
    test.each(['language', 'answered', 'answer'])('missing %s', (field) => {
      const output: Record<string, unknown> = { ...answered };
      delete output[field];
      expect(check(output).ok).toBe(false);
    });
    test('an extra field', () => {
      expect(check({ ...answered, confidence: 1 }).ok).toBe(false);
    });
    test('not an object at all', () => {
      for (const output of [null, 'text', 42, [answered]]) expect(check(output).ok).toBe(false);
    });
  });

  test('answered true with an empty answer is rejected', () => {
    expect(check({ ...answered, answer: '' }).ok).toBe(false);
    expect(check({ ...answered, answer: '   ' }).ok).toBe(false);
  });

  test('a 401-character answer is rejected; 400 passes, counted in code points', () => {
    expect(check({ ...answered, answer: 'a'.repeat(401) }).ok).toBe(false);
    expect(check({ ...answered, answer: 'a'.repeat(400) }).ok).toBe(true);
    expect(check({ ...answered, answer: '😀'.repeat(400) }).ok).toBe(true);
    // Over-long is rejected whether or not the question was answered.
    expect(check({ ...notAnswered, answer: 'a'.repeat(401) }).ok).toBe(false);
  });

  test('a right-to-left language code for a left-to-right question is rejected', () => {
    expect(check({ ...answered, language: 'he', answer: 'המועצה אישרה.' }).ok).toBe(false);
    expect(check({ ...notAnswered, language: 'ar' }).ok).toBe(false);
  });

  test('and the reverse: a left-to-right code for a right-to-left question', () => {
    expect(check(answered, HEBREW_QUESTION).ok).toBe(false);
    expect(check({ ...answered, language: 'he', answer: 'המועצה.' }, HEBREW_QUESTION).ok).toBe(
      true,
    );
  });

  test('the script of the answer itself is not tested', () => {
    // A correct English answer about a Hebrew article can be half Hebrew letters (names).
    const half = { ...answered, answer: 'It was approved by מועצת העיר תל אביב יפו.' };
    expect(check(half).ok).toBe(true);
  });

  test('language must be two or three lower-case letters', () => {
    for (const language of ['EN', 'e', 'engl', 'e1', '', 7]) {
      expect(check({ ...answered, language }).ok, String(language)).toBe(false);
    }
    expect(check({ ...answered, language: 'fil' }).ok).toBe(true);
  });

  test('answered must be a boolean, and answer a string', () => {
    expect(check({ ...answered, answered: 'true' }).ok).toBe(false);
    expect(check({ ...answered, answer: 42 }).ok).toBe(false);
  });
});

describe('Issue #28 criterion 2: text the database or the page cannot hold', () => {
  test.each(['A NUL\u0000 here.', 'A lone high \uD83D here.', 'A lone low \uDE00 here.'])(
    '%j in the answer is invalid, answered or not',
    (text) => {
      expect(check({ ...answered, answer: text })).toEqual({ ok: false });
      expect(check({ ...notAnswered, answer: text })).toEqual({ ok: false });
    },
  );

  test('a well-formed surrogate pair is valid', () => {
    expect(check({ ...answered, answer: 'The council 😀 approved it.' }).ok).toBe(true);
  });
});
