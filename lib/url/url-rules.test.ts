import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { normalizeUrl, validateUrl } from './url-rules';

/** `https://example.com/` padded in the path to exactly `length` characters. */
const padded = (length: number) => 'https://example.com/'.padEnd(length, 'a');

describe('Criterion 1: validation, every row of spec 6.3', () => {
  // Each refused form must be refused, with the row's code, by both entry points: validateUrl,
  // which also runs on every redirect hop, and normalizeUrl, the door.
  const refused: Record<string, Record<string, string[]>> = {
    invalid_url: {
      'over 2,048 characters': [padded(2_049), `https://example.com/#${'a'.repeat(2_100)}`],
      unparseable: [
        ...['', 'not a link', 'example.com/article', 'https://', 'https://exa mple.com/'],
        ...['http://256.1.1.1/', 'http://1.2.3.4.5/', 'http://0x100000000/'], // not IP literals
      ],
      'not http or https': [
        ...['ftp://example.com/a.html', 'file:///etc/passwd', 'javascript:alert(1)'],
        ...['data:text/html,<p>hi</p>', 'mailto:someone@example.com'],
        'ftp://127.0.0.1/', // although the address is blocked too
      ],
    },
    blocked_address: {
      'an explicit non-default port': [
        ...['https://example.com:8443/', 'http://example.com:8080/', 'http://example.com:22/'],
        ...['http://example.com:443/', 'https://example.com:80/', 'http://example.com:0/'],
      ],
      'a username or password': [
        ...['https://someone@example.com/', 'https://someone:secret@example.com/'],
        'https://:secret@example.com/',
      ],
      'an IP literal in any spelling': [
        ...['http://127.0.0.1/', 'http://10.0.0.1/', 'http://169.254.169.254/latest/meta-data/'],
        ...['http://93.184.216.34/', 'http://127.0.0.1./'], // a public one; a trailing dot
        ...['http://2130706433/', 'http://017700000001/', 'http://0x7f000001/'], // one number
        ...['http://0X7F.0.0.1/', 'http://0177.0.0.1/', 'http://0x7f.0x0.0x0.0x1/'], // octets
        ...['http://127.1/', 'http://127.0.1/', 'http://0x7f.1/'], // short forms
        ...['http://%31%32%37.0.0.1/', 'http://１２７.０.０.１/', 'http://①②⑦.0.0.1/'], // digits
        ...['http://[::1]/', 'http://[0:0:0:0:0:0:0:1]/', 'https://[2606:4700:4700::1111]/'],
        ...['http://[fd00::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/'],
        'http://[::127.0.0.1]/',
      ],
      // Found in review round 2: hosts the parser reads as names, which become IP literals once
      // their trailing dots are removed, and one that the parser rejects without them.
      'an IP literal once its trailing dots are removed': [
        ...['https://127.1../', 'https://0xa9.0xfe.0xa9.0xfe../latest/meta-data/'],
        ...['http://127.0.0.1../', 'http://2130706433../', 'https://example.123../'],
      ],
      'a host with no dot': ['http://intranet/', 'http://intranet./', 'https://com/'],
      localhost: ['http://localhost/', 'http://LOCALHOST/', 'http://localhost./'],
      '*.localhost': ['http://app.localhost/', 'http://a.b.localhost/'],
      '*.local': ['http://printer.local/', 'http://printer.local./'],
      '*.internal': [
        'http://db.internal/',
        'http://metadata.google.internal/',
        'http://DB.INTERNAL/',
      ],
      '*.home.arpa': ['http://router.home.arpa/', 'http://home.arpa/'],
      'several rules at once': ['http://someone@localhost:8080/'],
    },
  };
  for (const [code, rules] of Object.entries(refused)) {
    for (const [rule, forms] of Object.entries(rules)) {
      test.each(forms)(`${code}, ${rule}: %j`, (typed) => {
        expect(validateUrl(typed)).toEqual({ ok: false, code });
        expect(normalizeUrl(typed)).toEqual({ ok: false, code });
      });
    }
  }

  test.each([
    ...['https://example.com/', 'http://example.com/article', padded(2_048)],
    ...['https://example.com:443/', 'http://example.com:80/'], // a default port, written out
    ...['HTTPS://EXAMPLE.COM/', 'https://www.example.com/a/b?x=1', 'https://news.example.co.il/a'],
    ...['https://example.com./', 'https://@example.com/'], // a trailing dot; an empty username
    ...['https://בדיקה.example/', 'https://xn--5dbedt4e.example/'], // internationalized, punycode
    ...[
      'https://localhost.example.com/',
      'https://notlocal.example/',
      'https://home.arpa.example/',
    ],
  ])('accepted: %s; normalized twice, it is the same URL', (typed) => {
    expect(validateUrl(typed).ok).toBe(true);
    const once = normalizeUrl(typed);
    expect(once.ok).toBe(true);
    expect(once.ok && normalizeUrl(once.url)).toEqual(once);
  });
});

describe('Criterion 2: normalization, every rule of spec 6.3', () => {
  const A = 'https://example.com/a';
  const TRACKING = [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_term',
    'utm_content',
    'utm_id',
  ];
  const changed: Record<string, Array<[typed: string, url: string]>> = {
    'lower-cased scheme and host': [
      ['HTTPS://News.Example.COM/Path', 'https://news.example.com/Path'],
    ],
    punycode: [
      ['https://בדיקה.example/a', 'https://xn--5dbedt4e.example/a'],
      ['https://MÜNCHEN.example/', 'https://xn--mnchen-3ya.example/'],
    ],
    'no default port': [
      ['https://example.com:443/a', A],
      ['http://example.com:80/a', 'http://example.com/a'],
    ],
    'no trailing host dot': [
      ['https://example.com./a', A],
      ['https://example.com../a', A],
      ['https://www.example.co.il./a', 'https://www.example.co.il/a'],
    ],
    'no fragment': [
      [`${A}#section-2`, A],
      [`${A}#`, A],
      [`${A}?id=7#top`, `${A}?id=7`],
    ],
    'tracking parameters removed': [
      ...[...TRACKING, 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'igshid'].map(
        (name): [string, string] => [`${A}?${name}=x1`, A],
      ),
      [`${A}?utm%5Fsource=mail`, A], // the name, however it is encoded
      [`${A}?utm%5Fsource%FF=mail`, A], // an escape that is not UTF-8 hides nothing before it
      [`${A}?utm%5Fsource%E2%9C%93%FF=mail&id=7`, `${A}?id=7`],
      [`${A}?fbclid`, A], // with no value
      [`${A}?utm_source=mail&id=7&fbclid=x&page=2`, `${A}?id=7&page=2`],
    ],
    'remaining parameters sorted': [
      [`${A}?b=2&c=3&a=1`, `${A}?a=1&b=2&c=3`],
      [`${A}?b=1&a=2`, `${A}?a=2&b=1`], // by name, not by value
      [`${A}?b=0&a=2&a=1`, `${A}?a=2&a=1&b=0`], // a repeated name keeps its order
      [`${A}?a=first&%61=second`, `${A}?a=first&%61=second`], // however the name is spelled
      [`${A}?%61=first&b=0&a=second`, `${A}?%61=first&a=second&b=0`],
      [`${A}?%62=1&a=2`, `${A}?a=2&%62=1`], // by the decoded name; each keeps its own spelling
      [`${A}?b=2&&a=1&`, `${A}?a=1&b=2`], // empty parameters dropped
      [`${A}?`, A],
    ],
    'every rule at once': [
      [
        'HTTPS://WWW.Example.COM.:443/Path/?utm_source=x&b=2&a=1#frag',
        'https://www.example.com/Path/?a=1&b=2',
      ],
    ],
  };
  for (const [rule, rows] of Object.entries(changed)) {
    test.each(rows)(`${rule}: %s becomes %s`, (typed, url) => {
      expect(normalizeUrl(typed)).toEqual({ ok: true, url });
    });
  }

  // Each of these is its own URL: none is changed, so none is merged with another.
  const leftAlone: Record<string, string[]> = {
    'the path': ['https://example.com/Path/To/Article-7.html', `${A}%2Fb/%e2%9c%93`, `${A}//b`],
    'the trailing slash': [`${A}/`, A],
    'www.': ['https://www.example.com/a', A],
    'http versus https': ['http://example.com/a', A],
    'a parameter that only looks like tracking': [
      ...[
        `${A}?utm=1`,
        `${A}?utmsource=1`,
        `${A}?xutm_source=1`,
        `${A}?fbclid2=1`,
        `${A}?gclids=1`,
      ],
      `${A}?ref=utm_source&via=fbclid`,
    ],
    'a parameter in the encoding it came in': [`${A}?q=a%20b+c%2Fd`, `${A}?print`],
  };
  for (const [rule, urls] of Object.entries(leftAlone)) {
    test.each(urls)(`left alone, ${rule}: %s`, (url) => {
      expect(normalizeUrl(url)).toEqual({ ok: true, url });
    });
  }

  // Issue 15, item 1: normalizing is idempotent on every row above.
  test('every URL of these tables, normalized twice, is the same URL', () => {
    const typed = [
      ...Object.values(changed).flatMap((rows) => rows.flatMap(([from, to]) => [from, to])),
      ...Object.values(leftAlone).flat(),
    ];
    for (const url of typed) {
      const once = normalizeUrl(url);
      expect(once.ok && normalizeUrl(once.url), url).toEqual(once);
    }
  });

  test('the URL parser itself writes the empty path as a slash', () => {
    expect(normalizeUrl('https://example.com')).toEqual({ ok: true, url: 'https://example.com/' });
  });

  describe('the 2,048 limit is checked again after normalizing', () => {
    const INVALID = { ok: false, code: 'invalid_url' };
    // Each Hebrew letter in a path becomes six characters in the URL.
    const hebrewPath = (letters: number) => `https://example.com/${'א'.repeat(letters)}`;

    test('a URL that percent-encoding lengthens past 2,048 characters is refused', () => {
      expect(hebrewPath(400)).toHaveLength(420);
      expect(normalizeUrl(hebrewPath(400))).toEqual(INVALID);
    });

    test('exactly 2,048 characters after normalizing is accepted, and one more is refused', () => {
      const exact = normalizeUrl(hebrewPath(338)); // 20 characters and 338 letters of six
      expect(exact.ok && exact.url).toHaveLength(2_048);
      expect(normalizeUrl(`${hebrewPath(338)}a`)).toEqual(INVALID);
    });

    test('a URL over 2,048 characters as typed is refused even if normalizing would shorten it', () => {
      expect(normalizeUrl(`${A}?utm_source=${'x'.repeat(2_100)}`)).toEqual(INVALID);
    });
  });
});

describe('Issue 15, item 1: rebuilding the query changes no parameter', () => {
  const A = 'https://example.com/article';

  test.each([
    [`${A}??id=7`, `${A}??id=7`], // the first parameter is named `?id`
    [`${A}???a=1`, `${A}???a=1`],
    [`${A}??id=7&b=2&a=1`, `${A}??id=7&a=1&b=2`], // `?` sorts before letters
    [`${A}?b=2&?a=1`, `${A}??a=1&b=2`], // and keeps its `?` when it comes first
    [`${A}?utm_source=x&?id=7`, `${A}??id=7`],
    [`${A}?=1&b=2`, `${A}?=1&b=2`], // an empty name is a name
    [`${A}?a=b=c`, `${A}?a=b=c`],
  ])('%s becomes %s', (typed, url) => {
    expect(normalizeUrl(typed)).toEqual({ ok: true, url });
    expect(normalizeUrl(url)).toEqual({ ok: true, url });
  });

  /** The query's parameters as the parser left them: split on `&`, the empty ones dropped. */
  const parametersOf = (url: string) =>
    new URL(url).search
      .slice(1)
      .split('&')
      .filter((parameter) => parameter !== '');

  // A seeded generator, so a failure names a query that can be run again.
  function* oddQueries(count: number) {
    const pieces = ['a', 'B', 'id', '?', '??', '=', '==', '&', '&&', '+', ' ', '%20', '%2b', '%2B'];
    pieces.push('%3d', '%3D', '%26', '%3F', '%e2%9c%93', '%E2%9C%93', '%FF', '%', '%G1', 'é', '~');
    let seed = 15;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648);
    for (let n = 0; n < count; n += 1) {
      const length = next() % 9;
      yield Array.from({ length }, () => pieces[next() % pieces.length]).join('');
    }
  }

  test('normalizing any odd query twice gives the same URL, and every parameter is kept as it was', () => {
    for (const query of oddQueries(3_000)) {
      const typed = `${A}?${query}`;
      const once = normalizeUrl(typed);
      expect(once.ok, typed).toBe(true);
      if (!once.ok) continue;
      expect(normalizeUrl(once.url), typed).toEqual(once);
      // No name or value changed: the same parameters, character for character, reordered.
      expect(parametersOf(once.url).sort(), typed).toEqual(parametersOf(typed).sort());
    }
  });
});
