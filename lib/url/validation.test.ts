import { describe, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { MAX_URL_CHARS } from '../limits';
import { normalizeUrl, validateUrl } from './url-rules';

/** `https://example.com/` padded in the path to exactly `length` characters. */
function urlOfLength(length: number): string {
  const head = 'https://example.com/';
  return head + 'a'.repeat(length - head.length);
}

// One table per row of the validation rules of spec 6.3. Every refused form must be refused with
// the row's code by both entry points: validateUrl (which also runs on every redirect hop) and
// normalizeUrl (the door).

describe('refused as invalid_url', () => {
  const rows: Array<[rule: string, typed: string]> = [
    ['over 2,048 characters', urlOfLength(MAX_URL_CHARS + 1)],
    ['over 2,048 characters, all of it fragment', `https://example.com/#${'a'.repeat(2_100)}`],
    ['unparseable: empty', ''],
    ['unparseable: words', 'not a link'],
    ['unparseable: no scheme', 'example.com/article'],
    ['unparseable: no host', 'https://'],
    ['unparseable: a space in the host', 'https://exa mple.com/'],
    ['unparseable: an unclosed bracket', 'http://[::1/'],
    ['unparseable: a port that is not a port', 'https://example.com:65536/'],
    ['unparseable: an octet over 255', 'http://256.1.1.1/'],
    ['unparseable: five octets', 'http://1.2.3.4.5/'],
    ['unparseable: a number over 32 bits', 'http://0x100000000/'],
    ['not http or https: ftp', 'ftp://example.com/file.html'],
    ['not http or https: file', 'file:///etc/passwd'],
    ['not http or https: javascript', 'javascript:alert(1)'],
    ['not http or https: data', 'data:text/html,<p>hello</p>'],
    ['not http or https: mailto', 'mailto:someone@example.com'],
    ['not http or https: gopher', 'gopher://example.com/'],
    ['not http or https: ws', 'ws://example.com/'],
    ['not http or https: view-source', 'view-source:https://example.com/'],
    ['not http or https, although the address is blocked too', 'ftp://127.0.0.1/'],
  ];

  test.each(rows)('%s', (_rule, typed) => {
    expect(validateUrl(typed)).toEqual({ ok: false, code: 'invalid_url' });
    expect(normalizeUrl(typed)).toEqual({ ok: false, code: 'invalid_url' });
  });
});

describe('refused as blocked_address', () => {
  const rows: Array<[rule: string, typed: string]> = [
    ['an explicit non-default port', 'https://example.com:8443/'],
    ['an explicit non-default port: 8080 on http', 'http://example.com:8080/'],
    ['an explicit non-default port: 443 on http', 'http://example.com:443/'],
    ['an explicit non-default port: 80 on https', 'https://example.com:80/'],
    ['an explicit non-default port: 0', 'http://example.com:0/'],
    ['an explicit non-default port: 22', 'http://example.com:22/'],
    ['a username', 'https://someone@example.com/'],
    ['a username and a password', 'https://someone:secret@example.com/'],
    ['a password alone', 'https://:secret@example.com/'],
    ['an IP literal: dotted IPv4, loopback', 'http://127.0.0.1/'],
    ['an IP literal: dotted IPv4, private', 'http://10.0.0.1/'],
    ['an IP literal: dotted IPv4, metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['an IP literal: dotted IPv4, public', 'http://93.184.216.34/'],
    ['an IP literal: one decimal number', 'http://2130706433/'],
    ['an IP literal: one octal number', 'http://017700000001/'],
    ['an IP literal: one hex number', 'http://0x7f000001/'],
    ['an IP literal: hex with capitals', 'http://0X7F.0.0.1/'],
    ['an IP literal: octal octets', 'http://0177.0.0.1/'],
    ['an IP literal: hex octets', 'http://0x7f.0x0.0x0.0x1/'],
    ['an IP literal: two parts', 'http://127.1/'],
    ['an IP literal: three parts', 'http://127.0.1/'],
    ['an IP literal: mixed bases', 'http://0x7f.1/'],
    ['an IP literal: a trailing dot', 'http://127.0.0.1./'],
    ['an IP literal: percent-encoded digits', 'http://%31%32%37.0.0.1/'],
    ['an IP literal: full-width digits', 'http://１２７.０.０.１/'],
    ['an IP literal: circled digits', 'http://①②⑦.0.0.1/'],
    ['an IP literal: bracketed IPv6, loopback', 'http://[::1]/'],
    ['an IP literal: bracketed IPv6, written in full', 'http://[0:0:0:0:0:0:0:1]/'],
    ['an IP literal: bracketed IPv6, public', 'https://[2606:4700:4700::1111]/'],
    ['an IP literal: bracketed IPv6, unique local', 'http://[fd00::1]/'],
    ['an IP literal: IPv4-mapped IPv6, dotted', 'http://[::ffff:127.0.0.1]/'],
    ['an IP literal: IPv4-mapped IPv6, hex', 'http://[::ffff:7f00:1]/'],
    ['an IP literal: IPv4-compatible IPv6', 'http://[::127.0.0.1]/'],
    ['a host with no dot', 'http://intranet/'],
    ['a host with no dot, apart from the trailing one', 'http://intranet./'],
    ['a host with no dot: a top-level domain', 'https://com/'],
    ['localhost', 'http://localhost/'],
    ['localhost, in capitals', 'http://LOCALHOST/'],
    ['localhost, with a trailing dot', 'http://localhost./'],
    ['*.localhost', 'http://app.localhost/'],
    ['*.localhost, two labels down', 'http://a.b.localhost/'],
    ['*.local', 'http://printer.local/'],
    ['*.local, with a trailing dot', 'http://printer.local./'],
    ['*.internal', 'http://db.internal/'],
    ['*.internal: a cloud metadata name', 'http://metadata.google.internal/'],
    ['*.internal, in capitals', 'http://DB.INTERNAL/'],
    ['*.home.arpa', 'http://router.home.arpa/'],
    ['home.arpa itself', 'http://home.arpa/'],
    ['several rules at once', 'http://someone@localhost:8080/'],
  ];

  test.each(rows)('%s', (_rule, typed) => {
    expect(validateUrl(typed)).toEqual({ ok: false, code: 'blocked_address' });
    expect(normalizeUrl(typed)).toEqual({ ok: false, code: 'blocked_address' });
  });
});

describe('accepted', () => {
  const rows: Array<[form: string, typed: string, host: string]> = [
    ['https', 'https://example.com/', 'example.com'],
    ['http', 'http://example.com/article', 'example.com'],
    ['exactly 2,048 characters', urlOfLength(MAX_URL_CHARS), 'example.com'],
    ['the default port of https, written out', 'https://example.com:443/', 'example.com'],
    ['the default port of http, written out', 'http://example.com:80/', 'example.com'],
    ['a scheme and a host in capitals', 'HTTPS://EXAMPLE.COM/', 'example.com'],
    ['a www host with a path and a query', 'https://www.example.com/a/b?x=1', 'www.example.com'],
    ['a host of several labels', 'https://news.example.co.il/item', 'news.example.co.il'],
    ['a trailing host dot', 'https://example.com./', 'example.com.'],
    ['an empty username', 'https://@example.com/', 'example.com'],
    ['an internationalized host, in punycode', 'https://בדיקה.example/', 'xn--5dbedt4e.example'],
    ['a host already in punycode', 'https://xn--5dbedt4e.example/', 'xn--5dbedt4e.example'],
    ['a label that is a number, not the last', 'https://1.example.com/', '1.example.com'],
    [
      'localhost as a label, not the name',
      'https://localhost.example.com/',
      'localhost.example.com',
    ],
    ['local as a label, not the ending', 'https://local.example.com/', 'local.example.com'],
    [
      'internal as a label, not the ending',
      'https://internal.example.com/',
      'internal.example.com',
    ],
    ['a name that only ends like local', 'https://notlocal.example/', 'notlocal.example'],
    ['home.arpa as labels, not the ending', 'https://home.arpa.example/', 'home.arpa.example'],
  ];

  test.each(rows)('%s', (_form, typed, host) => {
    const checked = validateUrl(typed);
    expect(checked.ok).toBe(true);
    expect(checked.ok && checked.url.hostname).toBe(host);
    expect(normalizeUrl(typed).ok).toBe(true);
  });
});
