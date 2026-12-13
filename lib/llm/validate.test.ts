import { describe, expect, test } from 'vitest';
import { validateSummary } from './validate';

const ENGLISH_ARTICLE = 'The council approved the budget after a long debate. '.repeat(12);
const HEBREW_ARTICLE = 'המועצה אישרה את התקציב לאחר דיון ארוך. '.repeat(12);

const english = {
  language: 'en',
  steer_applied: false,
  takeaway: 'The budget passed after a long fight.',
  key_points: ['The council voted on Tuesday.', 'The debate ran for weeks.', 'Spending rises.'],
};
const hebrew = {
  language: 'he',
  steer_applied: false,
  takeaway: 'התקציב אושר אחרי מאבק ארוך.',
  key_points: ['המועצה הצביעה ביום שלישי.', 'הדיון נמשך שבועות.', 'ההוצאות עולות.'],
};

const check = (output: unknown, text = ENGLISH_ARTICLE) => validateSummary(output, text);

describe('Criterion 6: output validation (spec 8.3)', () => {
  test('a valid English summary of an English article passes', () => {
    expect(check(english)).toEqual({
      ok: true,
      summary: {
        language: 'en',
        takeaway: english.takeaway,
        keyPoints: english.key_points,
        steerApplied: false,
      },
    });
  });

  test('a valid Hebrew summary of a Hebrew article passes', () => {
    expect(check(hebrew, HEBREW_ARTICLE).ok).toBe(true);
  });

  test('a missing field is rejected', () => {
    for (const field of Object.keys(english)) {
      const output: Record<string, unknown> = { ...english };
      delete output[field];
      expect(check(output)).toEqual({ ok: false, rule: 1 });
    }
  });

  test('an extra field is rejected', () => {
    expect(check({ ...english, title: 'x' })).toEqual({ ok: false, rule: 1 });
  });

  test('output that is not an object is rejected', () => {
    for (const output of [null, 'text', [english], 3]) {
      expect(check(output)).toEqual({ ok: false, rule: 1 });
    }
  });

  test('a three-letter language code is rejected', () => {
    expect(check({ ...english, language: 'eng' })).toEqual({ ok: false, rule: 2 });
  });

  test('a two-letter code that is not ISO 639-1 is rejected, and so is upper case', () => {
    for (const language of ['xx', 'qq', 'EN', 'e', '']) {
      expect(check({ ...english, language })).toEqual({ ok: false, rule: 2 });
    }
  });

  test('a steer_applied that is not a boolean is rejected', () => {
    expect(check({ ...english, steer_applied: 'false' })).toEqual({ ok: false, rule: 2 });
  });

  test('a 241-character takeaway is rejected, and 240 passes', () => {
    expect(check({ ...english, takeaway: 'a'.repeat(241) })).toEqual({ ok: false, rule: 3 });
    expect(check({ ...english, takeaway: 'a'.repeat(240) }).ok).toBe(true);
  });

  test('lengths are counted in code points: 240 emoji pass, 241 do not', () => {
    expect(check({ ...english, takeaway: `${'😀'.repeat(120)}${'a'.repeat(120)}` }).ok).toBe(true);
    expect(check({ ...english, takeaway: `${'😀'.repeat(121)}${'a'.repeat(120)}` })).toEqual({
      ok: false,
      rule: 3,
    });
  });

  test('an empty takeaway is rejected', () => {
    expect(check({ ...english, takeaway: '' })).toEqual({ ok: false, rule: 3 });
  });

  test('two key points are rejected, and so are four', () => {
    const [a, b, c] = english.key_points;
    expect(check({ ...english, key_points: [a, b] })).toEqual({ ok: false, rule: 3 });
    expect(check({ ...english, key_points: [a, b, c, a] })).toEqual({ ok: false, rule: 3 });
  });

  test('a 201-character key point is rejected, and 200 passes', () => {
    const [a, b] = english.key_points;
    expect(check({ ...english, key_points: [a, b, 'k'.repeat(201)] })).toEqual({
      ok: false,
      rule: 3,
    });
    expect(check({ ...english, key_points: [a, b, 'k'.repeat(200)] }).ok).toBe(true);
  });

  test('an empty or non-string key point is rejected', () => {
    const [a, b] = english.key_points;
    expect(check({ ...english, key_points: [a, b, ''] })).toEqual({ ok: false, rule: 3 });
    expect(check({ ...english, key_points: [a, b, 3] })).toEqual({ ok: false, rule: 3 });
  });

  test('an English summary of a Hebrew article is rejected', () => {
    expect(check(english, HEBREW_ARTICLE)).toEqual({ ok: false, rule: 4 });
  });

  test('a Hebrew code on an English article is rejected', () => {
    expect(check(hebrew, ENGLISH_ARTICLE)).toEqual({ ok: false, rule: 4 });
  });

  test('a summary labelled Hebrew but written in English, for a Hebrew article, is rejected', () => {
    expect(check({ ...english, language: 'he' }, HEBREW_ARTICLE)).toEqual({ ok: false, rule: 5 });
  });

  test('one Hebrew field under 15% right-to-left letters is rejected', () => {
    const [a, b] = hebrew.key_points;
    expect(
      check(
        { ...hebrew, key_points: [a, b, 'The iPhone and Android and Windows x'] },
        HEBREW_ARTICLE,
      ),
    ).toEqual({ ok: false, rule: 5 });
  });
});

describe('Issue #28 criterion 2: text the database cannot store (spec 8.3 rule 6)', () => {
  const BAD = ['A NUL\u0000 here.', 'A lone high \uD83D here.', 'A lone low \uDE00 here.'];

  test.each(BAD)('%j in the takeaway is invalid', (text) => {
    expect(check({ ...english, takeaway: text })).toEqual({ ok: false, rule: 6 });
  });

  test.each(BAD)('%j in a key point is invalid', (text) => {
    for (const i of [0, 1, 2]) {
      const key_points = [...english.key_points];
      key_points[i] = text;
      expect(check({ ...english, key_points })).toEqual({ ok: false, rule: 6 });
    }
  });

  test('a well-formed surrogate pair is valid', () => {
    expect(check({ ...english, takeaway: 'The budget passed 😀.' }).ok).toBe(true);
  });
});
