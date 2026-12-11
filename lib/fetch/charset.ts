import 'server-only';

/**
 * Decodes a page's bytes by the response's charset, not as UTF-8 by assumption: older Hebrew
 * sites still serve windows-1255 (spec 17, item 9).
 *
 * In the order a browser asks: a byte order mark; the charset of the `Content-Type` header; a
 * `<meta>` in the first part of the page; UTF-8. A charset this runtime does not know is
 * skipped for the next source.
 */
export function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  const candidates = [
    charsetOfByteOrderMark(bytes),
    charsetOfHeader(contentType),
    charsetOfMeta(bytes),
    'utf-8',
  ];
  for (const label of candidates) {
    const decoder = decoderFor(label);
    if (decoder) return decoder.decode(bytes);
  }
  return new TextDecoder().decode(bytes);
}

/** How much of the page is searched for a `<meta>`: its head, on any page that has one. */
const META_SEARCH_BYTES = 4_096;

function decoderFor(label: string | null): TextDecoder | null {
  if (label === null) return null;
  try {
    // Bytes that are not valid in the charset become U+FFFD; a byte order mark is dropped.
    return new TextDecoder(label);
  } catch {
    return null;
  }
}

function charsetOfByteOrderMark(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  return null;
}

function charsetOfHeader(contentType: string | null): string | null {
  const match = /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(contentType ?? '');
  return match ? match[1] : null;
}

/**
 * Finds `<meta charset="…">` or `<meta http-equiv="Content-Type" content="…; charset=…">`.
 * The search reads the bytes as Latin-1, which keeps every ASCII character where it was.
 */
function charsetOfMeta(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, META_SEARCH_BYTES));
  const match = /<meta\s[^>]*?charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head);
  if (!match) return null;
  // A page whose <meta> could be read as ASCII is not UTF-16, whatever it says.
  return /^utf-16/i.test(match[1]) ? 'utf-8' : match[1];
}
