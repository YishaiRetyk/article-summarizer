import { describe, expect, test } from 'vitest';
import { judgeQuestion } from './question';

describe('The question at the door (spec 7.1 step 2, 18 items 2 and 3)', () => {
  test('is normalized like a steer: NFC, trimmed, whitespace collapsed', () => {
    expect(judgeQuestion('  Who   built\u00a0it?  ')).toEqual({
      ok: true,
      question: 'Who built it?',
    });
    expect(judgeQuestion('café?')).toEqual({ ok: true, question: 'café?' });
  });

  test('1 to 300 characters, counted in code points', () => {
    expect(judgeQuestion('a'.repeat(300))).toEqual({ ok: true, question: 'a'.repeat(300) });
    expect(judgeQuestion('a'.repeat(301))).toEqual({ ok: false });
    expect(judgeQuestion('😀'.repeat(300)).ok).toBe(true);
    expect(judgeQuestion('😀'.repeat(301)).ok).toBe(false);
  });

  test('empty after normalizing is refused', () => {
    for (const q of ['', '   ', '\u00a0']) expect(judgeQuestion(q)).toEqual({ ok: false });
  });

  test('a line break or another control character is refused, not folded into a space', () => {
    for (const q of [
      'Who\nbuilt it?',
      'Who\r\nbuilt it?',
      'a\tb',
      'a\u0000b',
      'a\u2028b',
      'a\u0085b',
    ]) {
      expect(judgeQuestion(q), JSON.stringify(q)).toEqual({ ok: false });
    }
  });

  test('angle brackets and links are allowed (spec 18 item 3)', () => {
    expect(judgeQuestion('Is <b> a tag on https://www.example.com?').ok).toBe(true);
    expect(judgeQuestion('What does </question> do?').ok).toBe(true);
  });
});
