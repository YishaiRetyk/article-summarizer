import 'server-only';

import { isIP } from 'node:net';
import { countCharacters } from '../characters';
import { MAX_URL_CHARS } from '../limits';

/**
 * The URL rules of spec 6.3: validation, which also runs on every redirect hop, and
 * normalization, which decides whether two submissions are the same article.
 */

export type UrlRefusal = { ok: false; code: 'invalid_url' | 'blocked_address' };

const INVALID: UrlRefusal = { ok: false, code: 'invalid_url' };
const BLOCKED: UrlRefusal = { ok: false, code: 'blocked_address' };

/** Names that never mean a public site, whatever DNS says: these, and any name under them. */
const BLOCKED_NAMES = ['localhost', 'local', 'internal', 'home.arpa'];

/** `utm_*` is matched by its prefix; the rest by the whole name. */
const TRACKING_NAMES = new Set(['fbclid', 'gclid', 'mc_cid', 'mc_eid', 'igshid']);

/**
 * Validates a URL as typed, or a redirect target, by the WHATWG URL parser's reading of it.
 * Makes no network call.
 */
export function validateUrl(typed: string): { ok: true; url: URL } | UrlRefusal {
  if (countCharacters(typed) > MAX_URL_CHARS || !URL.canParse(typed)) return INVALID;
  const url = new URL(typed);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return INVALID;

  // The parser drops a default port, so any port left is an explicit non-default one.
  if (url.port !== '' || url.username !== '' || url.password !== '') return BLOCKED;

  // The parser has lower-cased the host, turned it to punycode, and rewritten every spelling of
  // an IPv4 address (one number, octal, hex, short forms, encoded digits) as four decimal
  // octets. So an IP literal is a bracketed host or four such octets.
  const name = withoutTrailingDots(url.hostname);
  if (name.startsWith('[') || isIP(name) !== 0 || !name.includes('.')) return BLOCKED;
  if (BLOCKED_NAMES.some((blocked) => name === blocked || name.endsWith(`.${blocked}`))) {
    return BLOCKED;
  }
  return { ok: true, url };
}

function withoutTrailingDots(hostname: string): string {
  return hostname.replace(/\.+$/, '');
}

/**
 * Validates, then normalizes. The result's `url` is the URL of the glossary: the lookup key,
 * the address fetched, and the only form stored or shown.
 */
export function normalizeUrl(typed: string): { ok: true; url: string } | UrlRefusal {
  const validated = validateUrl(typed);
  if (!validated.ok) return validated;

  // Scheme and host in lower case, punycode and no default port are the parser's own work.
  // Path, trailing slash, `www.` and the scheme are left as they came.
  const { url } = validated;
  url.hostname = withoutTrailingDots(url.hostname);
  url.hash = '';
  url.search = normalizeQuery(url.search);

  // Percent-encoding can lengthen a URL, so the limit is checked again. The URL is ASCII by
  // now, so its length is its count of characters.
  return url.href.length > MAX_URL_CHARS ? INVALID : { ok: true, url: url.href };
}

/**
 * Removes the tracking parameters and sorts the rest by name. A name is judged and sorted by
 * what it decodes to, so every spelling of a name is the same name; each parameter keeps the
 * encoding it came in, since the URL is also the address fetched and a site may tell `%20` from
 * `+`.
 */
function normalizeQuery(search: string): string {
  const kept = search
    .slice(1)
    .split('&')
    .filter((parameter) => parameter !== '')
    .map((parameter) => ({ parameter, name: decodeLeniently(parameter.split('=', 1)[0]) }))
    .filter(({ name }) => !isTrackingName(name));
  // The sort is stable, so parameters that share a name keep their order.
  kept.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return kept.map(({ parameter }) => parameter).join('&');
}

function isTrackingName(name: string): boolean {
  return name.startsWith('utm_') || TRACKING_NAMES.has(name);
}

/**
 * Decodes a query name as a form does (`+` is a space), escape by escape: each run of escapes
 * that is valid UTF-8 is decoded, and an escape that is not is left as written. So `%FF` cannot
 * hide the `utm%5F` before it, as it would if one bad escape failed the whole name.
 */
function decodeLeniently(encoded: string): string {
  return encoded.replaceAll('+', ' ').replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    let decoded = '';
    let at = 0;
    while (at < run.length) {
      // A character is one to four escapes; the longest that decodes is taken.
      const escapes = [4, 3, 2, 1].find((count) => decodes(run.slice(at, at + 3 * count)));
      const length = 3 * (escapes ?? 1);
      const piece = run.slice(at, at + length);
      decoded += escapes === undefined ? piece : decodeURIComponent(piece);
      at += length;
    }
    return decoded;
  });
}

function decodes(escapes: string): boolean {
  try {
    decodeURIComponent(escapes);
    return true;
  } catch {
    return false;
  }
}
