import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { MAX_URL_CHARS } from '../limits';
import { normalizeUrl } from './url-rules';

function normalized(typed: string): string {
  const result = normalizeUrl(typed);
  if (!result.ok) throw new Error(`${typed} was refused as ${result.code}`);
  return result.url;
}

// One block of rows per rule of the normalization of spec 6.3: the URL as typed, and the URL.

describe('what normalization changes', () => {
  const rows: Array<[rule: string, typed: string, url: string]> = [
    ['lower-cased scheme', 'HTTPS://example.com/a', 'https://example.com/a'],
    ['lower-cased host', 'https://News.Example.COM/a', 'https://news.example.com/a'],
    ['punycode: a Hebrew host', 'https://בדיקה.example/a', 'https://xn--5dbedt4e.example/a'],
    ['punycode: a German host', 'https://münchen.example/', 'https://xn--mnchen-3ya.example/'],
    [
      'punycode: capitals folded first',
      'https://MÜNCHEN.example/',
      'https://xn--mnchen-3ya.example/',
    ],
    ['no default port: 443 on https', 'https://example.com:443/a', 'https://example.com/a'],
    ['no default port: 80 on http', 'http://example.com:80/a', 'http://example.com/a'],
    ['no trailing host dot', 'https://example.com./a', 'https://example.com/a'],
    ['no trailing host dot, however many', 'https://example.com../a', 'https://example.com/a'],
    ['no fragment', 'https://example.com/a#section-2', 'https://example.com/a'],
    ['no fragment: an empty one', 'https://example.com/a#', 'https://example.com/a'],
    ['no fragment, the query kept', 'https://example.com/a?id=7#top', 'https://example.com/a?id=7'],
    ['tracking: utm_source', 'https://example.com/a?utm_source=mail', 'https://example.com/a'],
    ['tracking: utm_medium', 'https://example.com/a?utm_medium=email', 'https://example.com/a'],
    [
      'tracking: utm_campaign',
      'https://example.com/a?utm_campaign=spring',
      'https://example.com/a',
    ],
    ['tracking: utm_term', 'https://example.com/a?utm_term=shoes', 'https://example.com/a'],
    ['tracking: utm_content', 'https://example.com/a?utm_content=top', 'https://example.com/a'],
    ['tracking: any utm_ name', 'https://example.com/a?utm_id=9&utm_x=1', 'https://example.com/a'],
    [
      'tracking: an encoded utm_ name',
      'https://example.com/a?utm%5Fsource=mail',
      'https://example.com/a',
    ],
    ['tracking: fbclid', 'https://example.com/a?fbclid=IwAR0', 'https://example.com/a'],
    ['tracking: gclid', 'https://example.com/a?gclid=Cj0K', 'https://example.com/a'],
    ['tracking: mc_cid', 'https://example.com/a?mc_cid=1a2b', 'https://example.com/a'],
    ['tracking: mc_eid', 'https://example.com/a?mc_eid=3c4d', 'https://example.com/a'],
    ['tracking: igshid', 'https://example.com/a?igshid=MzRl', 'https://example.com/a'],
    ['tracking: one with no value', 'https://example.com/a?fbclid', 'https://example.com/a'],
    [
      'tracking removed, the rest kept',
      'https://example.com/a?utm_source=mail&id=7&fbclid=IwAR0&page=2',
      'https://example.com/a?id=7&page=2',
    ],
    [
      'remaining parameters sorted',
      'https://example.com/a?b=2&c=3&a=1',
      'https://example.com/a?a=1&b=2&c=3',
    ],
    [
      'sorted by name, not by value',
      'https://example.com/a?b=1&a=2',
      'https://example.com/a?a=2&b=1',
    ],
    [
      'sorted: a repeated name keeps its order',
      'https://example.com/a?b=0&a=2&a=1',
      'https://example.com/a?a=2&a=1&b=0',
    ],
    [
      'sorted: empty parameters dropped',
      'https://example.com/a?b=2&&a=1&',
      'https://example.com/a?a=1&b=2',
    ],
    ['an empty query', 'https://example.com/a?', 'https://example.com/a'],
    [
      'every rule at once',
      'HTTPS://WWW.Example.COM.:443/Path/?utm_source=x&b=2&a=1#frag',
      'https://www.example.com/Path/?a=1&b=2',
    ],
  ];

  test.each(rows)('%s', (_rule, typed, url) => {
    expect(normalized(typed)).toBe(url);
  });
});

describe('what normalization leaves alone', () => {
  const rows: Array<[rule: string, url: string]> = [
    ['the path', 'https://example.com/Path/To/Article-7.html'],
    ['the path: its capitals', 'https://example.com/A/b/C'],
    ['the path: its percent-encoding, in either case', 'https://example.com/a%2Fb/%e2%9c%93'],
    ['the path: a doubled slash', 'https://example.com/a//b'],
    ['the trailing slash, present', 'https://example.com/a/'],
    ['the trailing slash, absent', 'https://example.com/a'],
    ['www.', 'https://www.example.com/a'],
    ['no www.', 'https://example.com/a'],
    ['http', 'http://example.com/a'],
    ['https', 'https://example.com/a'],
    ['a parameter that only looks like tracking: utm', 'https://example.com/a?utm=1'],
    ['a parameter that only looks like tracking: utmsource', 'https://example.com/a?utmsource=1'],
    [
      'a parameter that only looks like tracking: xutm_source',
      'https://example.com/a?xutm_source=1',
    ],
    ['a parameter that only looks like tracking: fbclid2', 'https://example.com/a?fbclid2=1'],
    ['a parameter that only looks like tracking: gclids', 'https://example.com/a?gclids=1'],
    ['tracking names as values', 'https://example.com/a?ref=utm_source&via=fbclid'],
    ['a value, in the encoding it came in', 'https://example.com/a?q=a%20b+c%2Fd'],
    ['a parameter with no value', 'https://example.com/a?print'],
  ];

  test.each(rows)('%s', (_rule, url) => {
    expect(normalized(url)).toBe(url);
  });

  test('the URL parser itself writes the empty path as a slash', () => {
    expect(normalized('https://example.com')).toBe('https://example.com/');
  });
});

describe('whether two submissions are the same article', () => {
  const same: Array<[a: string, b: string]> = [
    ['https://example.com/a?utm_source=mail', 'https://example.com/a'],
    ['https://example.com/a#comments', 'https://example.com/a'],
    ['https://EXAMPLE.com:443/a', 'https://example.com/a'],
    ['https://example.com./a', 'https://example.com/a'],
    ['https://example.com/a?b=2&a=1', 'https://example.com/a?a=1&b=2&fbclid=x'],
    ['https://בדיקה.example/a', 'https://xn--5dbedt4e.example/a'],
  ];
  test.each(same)('%s is %s', (a, b) => {
    expect(normalized(a)).toBe(normalized(b));
  });

  const different: Array<[a: string, b: string]> = [
    ['https://example.com/a', 'https://example.com/a/'],
    ['https://example.com/a', 'https://www.example.com/a'],
    ['https://example.com/a', 'http://example.com/a'],
    ['https://example.com/a', 'https://example.com/A'],
    ['https://example.com/a?id=1', 'https://example.com/a?id=2'],
  ];
  test.each(different)('%s is not %s', (a, b) => {
    expect(normalized(a)).not.toBe(normalized(b));
  });
});

describe('the 2,048 limit, checked again after normalizing', () => {
  test('a URL that percent-encoding lengthens past 2,048 characters is refused', () => {
    // 420 characters as typed. Each Hebrew letter becomes six characters in the URL.
    const typed = `https://example.com/${'א'.repeat(400)}`;
    expect(typed.length).toBeLessThanOrEqual(MAX_URL_CHARS);
    expect(new URL(typed).href.length).toBeGreaterThan(MAX_URL_CHARS);
    expect(normalizeUrl(typed)).toEqual({ ok: false, code: 'invalid_url' });
  });

  test('a URL that percent-encoding lengthens to exactly 2,048 characters is accepted', () => {
    const head = 'https://example.com/';
    const letters = 338; // 338 letters are 2,028 characters, and the head is 20.
    const typed = head + 'א'.repeat(letters);
    const result = normalizeUrl(typed);
    expect(result.ok && result.url.length).toBe(MAX_URL_CHARS);
  });

  test('one more character than that is refused', () => {
    const typed = `https://example.com/${'א'.repeat(338)}a`;
    expect(normalizeUrl(typed)).toEqual({ ok: false, code: 'invalid_url' });
  });

  test('a URL over 2,048 characters as typed is refused even if normalizing would shorten it', () => {
    const typed = `https://example.com/a?utm_source=${'x'.repeat(2_100)}`;
    expect(normalizeUrl(typed)).toEqual({ ok: false, code: 'invalid_url' });
  });

  test('characters are counted as code points, as the database counts them', () => {
    // 2,040 emoji are 4,080 UTF-16 units but 2,040 characters; they sit in the fragment, which
    // normalizing drops.
    const typed = `https://a.example/#${'😀'.repeat(2_029)}`;
    expect(Array.from(typed).length).toBe(MAX_URL_CHARS);
    expect(typed.length).toBeGreaterThan(MAX_URL_CHARS);
    expect(normalizeUrl(typed)).toEqual({ ok: true, url: 'https://a.example/' });
  });
});
