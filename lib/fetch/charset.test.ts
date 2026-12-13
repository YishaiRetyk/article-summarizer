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

/** Spaces a declaration `at` bytes into the page: ASCII filler before it, then the Hebrew. */
const atByte = (at: number, declaration: string) =>
  `<!doctype html><html><head><!--${'x'.repeat(at - 34)}-->${declaration}<title>${HEBREW}</title>`;

describe('Issue 15: the charset is read as the standards read it', () => {
  // Each page is windows-1255, served as text/html with no charset in the header, and declares
  // windows-1255 in a real <meta> after something that only looks like a declaration.
  test.each([
    ['item 5, a declaration inside a comment', '<!-- <meta charset="utf-8"> -->'],
    ['item 5, an unclosed-looking comment', '<!-- <meta charset=utf-8>'.concat(' -- >-->')],
    [
      'item 10, charset= in the text of another tag',
      '<meta name="description" content="This article discusses charset=utf-8">',
    ],
    ['item 10, in an attribute of another element', '<link title="<meta charset=utf-8>">'],
    ['item 10, in the text of the title', '<title><meta charset="utf-8"></title>'],
    ['in a script', '<script>document.write(\'<meta charset="utf-8">\')</script>'],
    ['a meta with no declaration in it', '<meta name="charset" content="utf-8">'],
    ['a content charset without http-equiv', '<meta content="text/html; charset=utf-8">'],
    [
      'an http-equiv that is not content-type',
      '<meta http-equiv="refresh" content="0; charset=utf-8">',
    ],
    ['an unknown label, skipped for the next', '<meta charset="klingon">'],
    ['a label TextDecoder refuses (UTF-7)', '<meta charset="utf-7">'],
    ['a replacement label (ISO-2022-KR)', '<meta charset="iso-2022-kr">'],
  ])('%s does not hide the real declaration', (_case, decoy) => {
    const page = withMeta(`${decoy}<meta charset="windows-1255">`);
    expect(decodeHtml(windows1255(page), 'text/html')).toBe(page);
  });

  test.each([
    ['item 13, a quoted > before the charset', '<meta data-note="a > b" charset="windows-1255">'],
    ['a quoted > in single quotes', "<meta data-note='a > b' charset='windows-1255'>"],
    ['mixed case', '<MeTa ChArSeT="WiNdOwS-1255">'],
    ['single quotes', "<meta charset='windows-1255'>"],
    ['no quotes', '<meta charset=windows-1255>'],
    ['a slash between attributes', '<meta/charset=windows-1255>'],
    ['spaces around the label', '<meta charset="  windows-1255 ">'],
    [
      'http-equiv in any case, content unquoted inside',
      '<meta HTTP-EQUIV="content-type" content="text/html;charset=windows-1255">',
    ],
    [
      'http-equiv, the charset quoted inside content',
      `<meta http-equiv="Content-Type" content='text/html; charset="windows-1255"'>`,
    ],
    ['the first attribute of a name is the one', '<meta charset="windows-1255" charset="utf-8">'],
    ['an alias label', '<meta charset="cp1255">'],
  ])('%s: read', (_case, meta) => {
    const page = withMeta(meta);
    expect(decodeHtml(windows1255(page), 'text/html')).toBe(page);
  });

  test('the first real declaration that names a known charset wins', () => {
    const page = withMeta('<meta charset="windows-1255"><meta charset="utf-8">');
    expect(decodeHtml(windows1255(page), 'text/html')).toBe(page);
  });

  // The HTML standard's prescan reads the first 1,024 bytes; a declaration that is not wholly
  // inside them is not read, and the page is decoded as UTF-8 (U+FFFD for each Hebrew byte).
  test('a <meta> wholly in the first 1,024 bytes is read; one that ends or starts after is not', () => {
    const meta = '<meta charset="windows-1255">';
    const inside = atByte(1_024 - meta.length, meta);
    expect(inside.indexOf(meta) + meta.length).toBe(1_024);
    expect(decodeHtml(windows1255(inside), 'text/html')).toBe(inside);
    for (const late of [atByte(1_025 - meta.length, meta), atByte(1_024, meta)]) {
      expect(decodeHtml(windows1255(late), 'text/html')).toContain('�');
    }
  });

  test('a UTF-16 label in a <meta> means UTF-8, as the standard says; x-user-defined means windows-1252', () => {
    const page = withMeta('<meta charset="utf-16le">');
    expect(decodeHtml(utf8(page), 'text/html')).toBe(page);
    const latin = '<meta charset="x-user-defined"><p>café</p>';
    const bytes = Uint8Array.from(latin, (character) => character.charCodeAt(0));
    expect(decodeHtml(bytes, 'text/html')).toBe(latin);
  });

  // The standard's order: a byte-order mark is certain, above the header and the page.
  test.each([
    ['UTF-8', [0xef, 0xbb, 0xbf], (text: string) => [...utf8(text)]],
    ['UTF-16LE', [0xff, 0xfe], (text: string) => [...Buffer.from(text, 'utf16le')]],
    ['UTF-16BE', [0xfe, 0xff], (text: string) => [...Buffer.from(text, 'utf16le').swap16()]],
  ])('a %s byte-order mark decides, over the header and a <meta>', (_name, bom, encode) => {
    const page = withMeta('<meta charset="windows-1255">');
    const bytes = Uint8Array.from([...bom, ...encode(page)]);
    expect(decodeHtml(bytes, 'text/html; charset=windows-1255')).toBe(page);
    expect(decodeHtml(bytes, 'text/html')).toBe(page);
  });

  test('the header charset of the media type that decides is the one used', () => {
    const page = withMeta('');
    const hebrew = windows1255(page);
    expect(decodeHtml(hebrew, 'text/plain; charset=utf-8, text/html; charset=windows-1255')).toBe(
      page,
    );
    // Same essence, no charset of its own: the earlier charset is kept (Fetch standard).
    expect(decodeHtml(hebrew, 'text/html; charset=windows-1255, text/html')).toBe(page);
    expect(decodeHtml(hebrew, 'text/html; x="a, charset=utf-8"; charset=windows-1255')).toBe(page);
  });

  test.each(['utf-7', 'iso-2022-kr', 'replacement', 'klingon', ''])(
    'a header label TextDecoder refuses (%j) is skipped for the page, then UTF-8',
    (label) => {
      const page = withMeta('<meta charset="windows-1255">');
      expect(decodeHtml(windows1255(page), `text/html; charset="${label}"`)).toBe(page);
      expect(decodeHtml(utf8(HEBREW), `text/html; charset="${label}"`)).toBe(HEBREW);
    },
  );
});

describe('Issue 15, item 15: XHTML and its XML declaration', () => {
  const XHTML = 'application/xhtml+xml';
  const xhtml = (declaration: string, meta = '') =>
    `${declaration}<html xmlns="http://www.w3.org/1999/xhtml"><head>${meta}<title>${HEBREW}</title></head></html>`;

  test.each([
    '<?xml version="1.0" encoding="windows-1255"?>',
    "<?xml version='1.0' encoding='WINDOWS-1255' standalone='yes'?>",
    '<?xml version="1.0"   encoding = "windows-1255" ?>',
  ])('an XHTML page is decoded by its XML declaration: %s', (declaration) => {
    const page = xhtml(declaration);
    expect(decodeHtml(windows1255(page), XHTML)).toBe(page);
    expect(decodeHtml(windows1255(page), `${XHTML}; charset=klingon`)).toBe(page);
  });

  test('the header still comes first, and the declaration before a <meta>', () => {
    const page = xhtml('<?xml version="1.0" encoding="utf-8"?>', '<meta charset="utf-8"/>');
    expect(decodeHtml(windows1255(page), `${XHTML}; charset=windows-1255`)).toBe(page);
    const declared = xhtml(
      '<?xml version="1.0" encoding="windows-1255"?>',
      '<meta charset="utf-8"/>',
    );
    expect(decodeHtml(windows1255(declared), XHTML)).toBe(declared);
  });

  test.each([
    ['not at the very start', ` <?xml version="1.0" encoding="windows-1255"?>`],
    ['inside a comment', '<!-- <?xml version="1.0" encoding="windows-1255"?> -->'],
    ['with no version first', '<?xml encoding="windows-1255"?>'],
    ['never closed', '<?xml version="1.0" encoding="windows-1255"'],
  ])('a declaration %s is not one: UTF-8', (_case, declaration) => {
    const page = xhtml(declaration);
    expect(decodeHtml(windows1255(page), XHTML)).toContain('�');
    expect(decodeHtml(utf8(page), XHTML)).toBe(page);
  });

  test('a text/html page is not decoded by an XML declaration, which HTML does not read', () => {
    const page = xhtml('<?xml version="1.0" encoding="windows-1255"?>');
    expect(decodeHtml(windows1255(page), 'text/html')).toContain('�');
  });

  test('an XHTML page with no declaration falls back to its <meta>, then UTF-8', () => {
    const page = xhtml('', '<meta charset="windows-1255"/>');
    expect(decodeHtml(windows1255(page), XHTML)).toBe(page);
    expect(decodeHtml(utf8(xhtml('')), XHTML)).toBe(xhtml(''));
  });
});

describe('Issue #28: a decoded page never holds an unpaired surrogate', () => {
  test('UTF-16 bytes of a lone surrogate decode to U+FFFD, so neither the title nor the text can carry one', () => {
    // "A", a lone high surrogate, "B" in UTF-16LE with its byte-order mark.
    const bytes = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x3d, 0xd8, 0x42, 0x00]);
    expect(decodeHtml(bytes, 'text/html; charset=utf-16le')).toBe('A\uFFFDB');
    // UTF-8 bytes of an encoded surrogate (ED A0 80) are not UTF-8 at all.
    expect(
      decodeHtml(new Uint8Array([0x41, 0xed, 0xa0, 0x80, 0x42]), 'text/html; charset=utf-8'),
    ).not.toMatch(/[\uD800-\uDFFF]/);
  });
});
