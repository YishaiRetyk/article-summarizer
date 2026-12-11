import 'server-only';

import { isIP } from 'node:net';
import { countCharacters } from '../characters';
import { MAX_URL_CHARS } from '../limits';

/**
 * The URL rules of spec 6.3: validation, which also runs on every redirect hop, and
 * normalization, which decides whether two submissions are the same article.
 */

export type UrlRefusal = 'invalid_url' | 'blocked_address';

export type ValidatedUrl = { ok: true; url: URL } | { ok: false; code: UrlRefusal };

export type NormalizedUrl = { ok: true; url: string } | { ok: false; code: UrlRefusal };

/** Names that never mean a public site, whatever DNS says: these, and any name under them. */
const BLOCKED_NAMES = ['localhost', 'home.arpa'];
const BLOCKED_ENDINGS = ['.localhost', '.local', '.internal', '.home.arpa'];

/** `utm_*` is matched by its prefix; the rest by the whole name. */
const TRACKING_PREFIX = 'utm_';
const TRACKING_NAMES = new Set(['fbclid', 'gclid', 'mc_cid', 'mc_eid', 'igshid']);

/**
 * Validates a URL as typed, or a redirect target, by the WHATWG URL parser's reading of it.
 * Makes no network call.
 */
export function validateUrl(typed: string): ValidatedUrl {
  if (countCharacters(typed) > MAX_URL_CHARS) return { ok: false, code: 'invalid_url' };

  let url: URL;
  try {
    url = new URL(typed);
  } catch {
    return { ok: false, code: 'invalid_url' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, code: 'invalid_url' };
  }

  // The parser drops a default port, so any port left is an explicit non-default one.
  if (url.port !== '') return { ok: false, code: 'blocked_address' };
  if (url.username !== '' || url.password !== '') return { ok: false, code: 'blocked_address' };
  if (isBlockedHost(url.hostname)) return { ok: false, code: 'blocked_address' };

  return { ok: true, url };
}

/**
 * The parser has already lower-cased the host, turned it to punycode, and rewritten every
 * spelling of an IPv4 address (one number, octal, hex, short forms, encoded or full-width
 * digits) as four decimal octets. So an IP literal is a bracketed host or four such octets.
 */
function isBlockedHost(hostname: string): boolean {
  if (hostname.startsWith('[')) return true;
  const name = withoutTrailingDots(hostname);
  if (isIP(name) !== 0) return true;
  if (!name.includes('.')) return true;
  if (BLOCKED_NAMES.includes(name)) return true;
  return BLOCKED_ENDINGS.some((ending) => name.endsWith(ending));
}

function withoutTrailingDots(hostname: string): string {
  return hostname.replace(/\.+$/, '');
}

/**
 * Validates, then normalizes. The result's `url` is the URL of the glossary: the lookup key,
 * the address fetched, and the only form stored or shown.
 */
export function normalizeUrl(typed: string): NormalizedUrl {
  const validated = validateUrl(typed);
  if (!validated.ok) return validated;

  // Scheme and host in lower case, punycode and no default port are the parser's own work.
  // Path, trailing slash, `www.` and the scheme are left as they came.
  const url = validated.url;
  url.hostname = withoutTrailingDots(url.hostname);
  url.hash = '';
  url.search = normalizeQuery(url.search);

  // Percent-encoding can lengthen a URL, so the limit is checked again. The URL is ASCII by
  // now, so its length is its count of characters.
  if (url.href.length > MAX_URL_CHARS) return { ok: false, code: 'invalid_url' };
  return { ok: true, url: url.href };
}

/**
 * Removes the tracking parameters and sorts the rest by name. Each parameter stays in the
 * encoding it came in: the URL is also the address fetched, and a site may read `%20` and `+`
 * differently.
 */
function normalizeQuery(search: string): string {
  const kept = search
    .replace(/^\?/, '')
    .split('&')
    .filter((parameter) => parameter !== '')
    .map((parameter) => ({ parameter, name: parameter.split('=', 1)[0] }))
    .filter(({ name }) => !isTrackingName(name));
  // The sort is stable, so parameters that share a name keep their order.
  kept.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return kept.map(({ parameter }) => parameter).join('&');
}

function isTrackingName(encodedName: string): boolean {
  const name = decodeName(encodedName);
  return name.startsWith(TRACKING_PREFIX) || TRACKING_NAMES.has(name);
}

function decodeName(encodedName: string): string {
  try {
    return decodeURIComponent(encodedName.replaceAll('+', ' '));
  } catch {
    return encodedName;
  }
}
