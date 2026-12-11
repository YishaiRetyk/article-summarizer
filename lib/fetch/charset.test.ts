import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { decodeHtml } from './charset';
import { windows1255 } from './testing/windows-1255';

const HEBREW = 'שלום עולם, זאת בדיקה של קידוד ישן';
const utf8 = (text: string) => new TextEncoder().encode(text);

describe('a windows-1255 page decodes to correct Hebrew', () => {
  test('the fixture is windows-1255: one byte a letter, and not valid UTF-8', () => {
    const bytes = windows1255(HEBREW);
    expect(bytes.length).toBe(HEBREW.length);
    expect(bytes[0]).toBe(0xf9); // shin
    expect(new TextDecoder('utf-8').decode(bytes)).not.toContain('שלום');
    expect(new TextDecoder('utf-8').decode(bytes)).toContain('�');
  });

  test('by the charset of the Content-Type header', () => {
    const bytes = windows1255(`<html><body><p>${HEBREW}</p></body></html>`);
    expect(decodeHtml(bytes, 'text/html; charset=windows-1255')).toBe(
      `<html><body><p>${HEBREW}</p></body></html>`,
    );
  });

  test.each([
    'text/html;charset=windows-1255',
    'text/html; charset="windows-1255"',
    'Text/HTML; Charset=WINDOWS-1255',
    'text/html; boundary=x; charset=windows-1255',
    'text/html; charset=iso-8859-8',
    'text/html; charset=iso-8859-8-i',
    'text/html; charset=hebrew',
  ])('by the header, written as %j', (contentType) => {
    expect(decodeHtml(windows1255(`<p>${HEBREW}</p>`), contentType)).toBe(`<p>${HEBREW}</p>`);
  });

  test.each([
    '<meta charset="windows-1255">',
    '<meta charset=windows-1255>',
    "<META CHARSET='Windows-1255'>",
    '<meta http-equiv="Content-Type" content="text/html; charset=windows-1255">',
    '<meta content="text/html; charset=windows-1255" http-equiv="Content-Type">',
  ])('by the page, when the header names no charset: %s', (meta) => {
    const html = `<!doctype html><html><head>${meta}<title>${HEBREW}</title></head></html>`;
    expect(decodeHtml(windows1255(html), 'text/html')).toBe(html);
    expect(decodeHtml(windows1255(html), null)).toBe(html);
  });

  test('the header is believed before the page', () => {
    const html = `<html><head><meta charset="utf-8"></head><body>${HEBREW}</body></html>`;
    expect(decodeHtml(windows1255(html), 'text/html; charset=windows-1255')).toBe(html);
  });

  test('a charset nobody knows in the header leaves the question to the page', () => {
    const html = `<html><head><meta charset="windows-1255"></head><body>${HEBREW}</body></html>`;
    expect(decodeHtml(windows1255(html), 'text/html; charset=klingon-8')).toBe(html);
  });
});

describe('the other cases', () => {
  test('UTF-8 when the header says so', () => {
    expect(decodeHtml(utf8(`<p>${HEBREW}</p>`), 'text/html; charset=utf-8')).toBe(
      `<p>${HEBREW}</p>`,
    );
  });

  test('UTF-8 when neither the header nor the page names a charset', () => {
    expect(decodeHtml(utf8(`<p>${HEBREW}</p>`), 'text/html')).toBe(`<p>${HEBREW}</p>`);
  });

  test('UTF-8 when every charset named is unknown', () => {
    const html = `<html><head><meta charset="klingon-8"></head><body>${HEBREW}</body></html>`;
    expect(decodeHtml(utf8(html), 'text/html; charset=klingon-9')).toBe(html);
  });

  test('windows-1252 for a Western page that says so', () => {
    const bytes = Uint8Array.from([0x63, 0x61, 0x66, 0xe9]); // "café"
    expect(decodeHtml(bytes, 'text/html; charset=windows-1252')).toBe('café');
  });

  test('a UTF-8 byte order mark outranks the header, and is not part of the text', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8(`<p>${HEBREW}</p>`)]);
    expect(decodeHtml(bytes, 'text/html; charset=windows-1255')).toBe(`<p>${HEBREW}</p>`);
  });

  test('a page that claims UTF-16 in readable ASCII is UTF-8', () => {
    const html = `<html><head><meta charset="utf-16"></head><body>${HEBREW}</body></html>`;
    expect(decodeHtml(utf8(html), 'text/html')).toBe(html);
  });

  test('a charset named far below the head is not looked for', () => {
    const html = `<html><body>${'<p>filler</p>'.repeat(400)}<meta charset="windows-1255">${HEBREW}</body></html>`;
    expect(decodeHtml(utf8(html), 'text/html')).toBe(html);
  });

  test('an empty body is an empty string', () => {
    expect(decodeHtml(new Uint8Array(0), 'text/html; charset=windows-1255')).toBe('');
  });
});
