import 'server-only';

/** How much of the page is searched for a `<meta>`: its head, on any page that has one. */
const META_SEARCH_BYTES = 4_096;

/**
 * Decodes a page's bytes by the response's charset, not as UTF-8 by assumption: older Hebrew
 * sites still serve windows-1255 (spec 17, item 9).
 *
 * The charset of the `Content-Type` header is asked first, then a `<meta>` in the first part
 * of the page, then UTF-8. A charset this runtime does not know is skipped for the next
 * source. Bytes that are invalid in the charset become U+FFFD.
 */
export function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  for (const label of [headerCharset(contentType), metaCharset(bytes)]) {
    try {
      if (label !== undefined) return new TextDecoder(label).decode(bytes);
    } catch {
      // Not a charset this runtime knows.
    }
  }
  return new TextDecoder().decode(bytes);
}

/**
 * The first `charset` parameter of a `Content-Type` header, read parameter by parameter as the
 * WHATWG MIME type parser reads them: a quoted value runs to its closing quote, backslash
 * escapes included, so a `;` or a `charset=` inside it belongs to that value.
 */
function headerCharset(contentType: string | null): string | undefined {
  const header = contentType ?? '';
  let at = header.indexOf(';');
  while (at !== -1) {
    at += 1; // past the `;`
    const equals = header.indexOf('=', at);
    const semicolon = header.indexOf(';', at);
    if (equals === -1) return undefined;
    if (semicolon !== -1 && semicolon < equals) {
      at = semicolon; // a parameter with no value
      continue;
    }
    const name = header.slice(at, equals).trim().toLowerCase();
    let start = equals + 1;
    while (header[start] === ' ' || header[start] === '\t') start += 1;
    let value: string;
    if (header[start] === '"') {
      value = '';
      at = start + 1;
      while (at < header.length && header[at] !== '"') {
        if (header[at] === '\\' && at + 1 < header.length) at += 1;
        value += header[at];
        at += 1;
      }
      at = header.indexOf(';', at);
    } else {
      at = header.indexOf(';', start);
      value = header.slice(start, at === -1 ? undefined : at).trim();
    }
    if (name === 'charset' && value !== '') return value;
  }
  return undefined;
}

/**
 * Finds `<meta charset="…">` or `<meta http-equiv="Content-Type" content="…; charset=…">`.
 * The search reads the bytes as Latin-1, which keeps every ASCII character where it was.
 */
function metaCharset(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, META_SEARCH_BYTES));
  return /<meta\s[^>]*?charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1];
}
