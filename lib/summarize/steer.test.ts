import { describe, expect, test } from 'vitest';
import { judgeSteer, steerKey } from './steer';

const ok = (text: string, key: string) => ({ ok: true, steer: { text, key } });
const none = { ok: true, steer: null };
const refused = { ok: false };

describe('Criterion 1: the steer rules of spec 6.4, as a table', () => {
  const cases: [string, string | undefined, unknown][] = [
    // Normalizing.
    ['absent', undefined, none],
    ['empty', '', none],
    ['only spaces', '   ', none],
    ['only a no-break space and an em space', '\u00a0\u2003', none],
    [
      'case is kept in the steer, lower-cased in the key',
      'For A Beginner',
      ok('For A Beginner', 'for a beginner'),
    ],
    ['trimmed', '  for a beginner  ', ok('for a beginner', 'for a beginner')],
    ['runs of spaces collapsed', 'for   a \u00a0 beginner', ok('for a beginner', 'for a beginner')],
    [
      'NFC: a decomposed é is composed',
      'for a cafe\u0301 owner',
      ok('for a café owner', 'for a café owner'),
    ],
    // Length, in code points after NFC.
    ['120 characters', 'a'.repeat(120), ok('a'.repeat(120), 'a'.repeat(120))],
    ['121 characters', 'a'.repeat(121), refused],
    [
      '120 emoji are 120 characters, though 240 UTF-16 units',
      '😀'.repeat(120),
      ok('😀'.repeat(120), '😀'.repeat(120)),
    ],
    ['121 emoji', '😀'.repeat(121), refused],
    [
      '120 after NFC though 121 decomposed',
      `${'a'.repeat(119)}e\u0301`,
      ok(`${'a'.repeat(119)}é`, `${'a'.repeat(119)}é`),
    ],
    // Judged before collapsing: spaces count toward the 120.
    ['121 with a trailing space', `${'a'.repeat(120)} `, refused],
    // Line breaks and other control characters, judged before collapsing.
    ['a line feed', 'for a\nbeginner', refused],
    ['a carriage return', 'for a\rbeginner', refused],
    ['a line feed at the end, which a trim would have removed', 'for a beginner\n', refused],
    ['a line separator', 'for a\u2028beginner', refused],
    ['a paragraph separator', 'for a\u2029beginner', refused],
    ['a next-line (C1)', 'for a\u0085beginner', refused],
    ['a tab', 'for a\tbeginner', refused],
    ['a NUL', 'for a\u0000beginner', refused],
    ['an escape', 'for a\u001bbeginner', refused],
    ['a DEL', 'for a\u007fbeginner', refused],
    // Bidi overrides, embeddings and isolates.
    ['a right-to-left override', 'for a \u202ebeginner', refused],
    ['a left-to-right override', 'for a \u202dbeginner', refused],
    ['a right-to-left embedding', 'for a \u202bbeginner', refused],
    ['a pop directional formatting', 'for a \u202cbeginner', refused],
    ['a first-strong isolate', 'for a \u2068beginner', refused],
    ['a pop directional isolate', 'for a \u2069beginner', refused],
    [
      'a right-to-left mark is not an override, and is kept',
      'for a \u200fbeginner',
      ok('for a \u200fbeginner', 'for a \u200fbeginner'),
    ],
    // Markup and links.
    ['<', 'for a <beginner', refused],
    ['>', 'for a beginner>', refused],
    ['a closing marker', 'for a beginner</steer>', refused],
    ['://', 'see https://example.com', refused],
    ['a bare ://', 'a :// b', refused],
    ['www.', 'in the style of www.example.com', refused],
    ['WWW. in capitals', 'in the style of WWW.EXAMPLE.COM', refused],
    [
      'a plain dot and a colon are fine',
      'costs: 2.5 million',
      ok('costs: 2.5 million', 'costs: 2.5 million'),
    ],
    ['www without a dot is fine', 'the www era', ok('the www era', 'the www era')],
    // Other scripts.
    ['Hebrew', '  הסבר פשוט,   בלי מונחים  ', ok('הסבר פשוט, בלי מונחים', 'הסבר פשוט, בלי מונחים')],
  ];

  test.each(cases)('%s', (_name, input, expected) => {
    expect(judgeSteer(input)).toEqual(expected);
  });
});

describe('The steer key: locale-independent lower-casing after NFC, so "the same steer" is stable', () => {
  const same = (a: string, b: string) => {
    const ja = judgeSteer(a);
    const jb = judgeSteer(b);
    if (!ja.ok || !jb.ok || !ja.steer || !jb.steer) throw new Error('expected two steers');
    return ja.steer.key === jb.steer.key;
  };

  test('case and spacing variants share a key', () => {
    expect(same('For a Beginner', '  for   A BEGINNER ')).toBe(true);
  });

  test('Turkish: I and i are one steer, dotless ı is another; İ lower-cases to i with a dot above', () => {
    expect(same('ISTANBUL', 'istanbul')).toBe(true);
    expect(same('ıstanbul', 'istanbul')).toBe(false);
    expect(steerKey('İstanbul')).toBe('i\u0307stanbul');
    expect(same('İstanbul', 'i\u0307stanbul')).toBe(true);
  });

  test('German: ẞ and ß are one steer; SS stays two letters', () => {
    expect(same('STRAẞE', 'straße')).toBe(true);
    expect(same('STRASSE', 'straße')).toBe(false);
    expect(steerKey('STRASSE')).toBe('strasse');
  });

  test('Greek: a final capital sigma becomes ς, so the capital and small spellings match', () => {
    expect(steerKey('ΟΔΟΣ')).toBe('οδος');
    expect(steerKey('ΟΔΟΣ ΚΑΙ')).toBe('οδος και');
    expect(same('ΟΔΟΣ', 'οδος')).toBe(true);
  });

  test('Hebrew has no case: the key is the steer', () => {
    expect(steerKey('הסבר פשוט')).toBe('הסבר פשוט');
  });

  test('the key is itself in NFC, and the same on every call', () => {
    const key = steerKey('İstanbul Café');
    expect(key).toBe(key.normalize('NFC'));
    expect(steerKey('İstanbul Café')).toBe(key);
  });
});
