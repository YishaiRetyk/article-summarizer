import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { decodeHtml } from './charset';
import { windows1255 } from './testing/windows-1255';

const HEBREW = 'שלום עולם, זאת בדיקה של קידוד ישן';
const utf8 = (text: string) => new TextEncoder().encode(text);
const withMeta = (meta: string) => `<html><head>${meta}<title>${HEBREW}</title></head></html>`;

describe('Criterion 7: decoding by the charset of the response', () => {
  test('the fixture is windows-1255: one byte a letter, and not valid UTF-8', () => {
    const bytes = windows1255(HEBREW);
    expect([bytes.length, bytes[0]]).toEqual([HEBREW.length, 0xf9]); // 0xF9 is shin
    expect(new TextDecoder().decode(bytes)).toContain('�');
  });

  test.each([
    'text/html; charset=windows-1255',
    'Text/HTML;Charset="WINDOWS-1255"',
    'text/html; boundary=x; charset=iso-8859-8',
    'text/html; note="old; charset=utf-8"; charset=windows-1255', // a quoted value is one value
    'text/html; note="a \\"; charset=utf-8"; charset=windows-1255', // with an escaped quote in it
    'text/html; charset=windows-1255; charset=utf-8', // the first charset is the one
    'text/html; flag; charset = "windows-1255"', // a parameter with no value; spaces around `=`
  ])('a windows-1255 page decodes to correct Hebrew by the header %j', (contentType) => {
    expect(decodeHtml(windows1255(HEBREW), contentType)).toBe(HEBREW);
  });

  test.each([
    "<META CHARSET='Windows-1255'>",
    '<meta http-equiv="Content-Type" content="text/html; charset=windows-1255">',
  ])('and by the page, when the header names no charset: %s', (meta) => {
    expect(decodeHtml(windows1255(withMeta(meta)), 'text/html')).toBe(withMeta(meta));
    expect(decodeHtml(windows1255(withMeta(meta)), null)).toBe(withMeta(meta));
  });

  test('the header is believed before the page, unless nobody knows its charset', () => {
    const utf8Meta = withMeta('<meta charset="utf-8">');
    expect(decodeHtml(windows1255(utf8Meta), 'text/html; charset=windows-1255')).toBe(utf8Meta);
    const hebrewMeta = withMeta('<meta charset="windows-1255">');
    expect(decodeHtml(windows1255(hebrewMeta), 'text/html; charset=klingon')).toBe(hebrewMeta);
  });

  test('UTF-8 by the header, by default, and when every charset named is unknown', () => {
    expect(decodeHtml(utf8(HEBREW), 'text/html; charset=utf-8')).toBe(HEBREW);
    expect(decodeHtml(utf8(HEBREW), 'text/html')).toBe(HEBREW);
    const unknown = withMeta('<meta charset="klingon">');
    expect(decodeHtml(utf8(unknown), 'text/html; charset=klingon')).toBe(unknown);
  });

  test('a <meta> far below the head is not looked for', () => {
    const late = `${'<p>filler</p>'.repeat(400)}<meta charset="windows-1255">${HEBREW}`;
    expect(decodeHtml(utf8(late), 'text/html')).toBe(late);
  });
});
