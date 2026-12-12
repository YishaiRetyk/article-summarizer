import 'server-only';

import { Parser } from 'htmlparser2';
import { extractMediaType } from './content-type';

/** The HTML standard's prescan reads this many bytes for a `<meta>`, and no more. */
const PRESCAN_BYTES = 1_024;

/**
 * Decodes a page's bytes by the page's encoding, not as UTF-8 by assumption: older Hebrew
 * sites still serve windows-1255 (spec 17, item 9).
 *
 * The encoding is decided as the HTML standard's encoding sniffing algorithm decides it:
 *
 * 1. A byte-order mark (UTF-8, UTF-16LE, UTF-16BE). The standard puts it above everything.
 * 2. The charset of the `Content-Type` header, of the media type that decides by the Fetch
 *    standard (see content-type.ts).
 * 3. For `application/xhtml+xml`, the encoding of the XML declaration at the start of the page.
 * 4. The prescan: the first `<meta charset>` or `<meta http-equiv="content-type"
 *    content="…charset=…">` start tag in the first 1,024 bytes.
 * 5. UTF-8.
 *
 * A label is looked up as the Encoding standard says, through `TextDecoder`. A label it does
 * not know, and one it refuses (UTF-7, the `replacement` labels such as ISO-2022-KR), is not
 * an encoding: that source is skipped for the next one. Bytes that are invalid in the chosen
 * encoding become U+FFFD.
 */
export function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  const mediaType = extractMediaType(contentType);
  const encoding =
    byteOrderMark(bytes) ??
    encodingOf(mediaType?.charset) ??
    (mediaType?.essence === 'application/xhtml+xml' ? xmlDeclaredEncoding(bytes) : undefined) ??
    prescan(bytes) ??
    'utf-8';
  // A decoder strips the byte-order mark of its own encoding.
  return new TextDecoder(encoding).decode(bytes);
}

/** The Encoding standard's name for a label, or undefined if it names no usable encoding. */
function encodingOf(label: string | undefined): string | undefined {
  if (label === undefined) return undefined;
  try {
    return new TextDecoder(label).encoding;
  } catch {
    return undefined; // unknown, or refused by TextDecoder (UTF-7, `replacement`)
  }
}

function byteOrderMark(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  return undefined;
}

/** The first bytes as text. Every ASCII byte keeps its place, which is all a declaration uses. */
function asAscii(bytes: Uint8Array, length: number): string {
  return new TextDecoder('windows-1252').decode(bytes.subarray(0, length));
}

/**
 * The encoding of an XML declaration, which XML allows only at the very first byte:
 * `<?xml version="1.0" encoding="…"?>`, with `standalone` optional after it. The grammar is
 * XML 1.0's own (productions 23 to 32 and 80 to 81), anchored at the start, and the
 * declaration must be closed. UTF-16 is read as UTF-8: a declaration readable as ASCII
 * is not in UTF-16 (the HTML standard's rule for a `<meta>` too).
 */
function xmlDeclaredEncoding(bytes: Uint8Array): string | undefined {
  const declaration =
    /^<\?xml[\t\n\r ]+version[\t\n\r ]*=[\t\n\r ]*(["'])1\.[0-9]+\1[\t\n\r ]+encoding[\t\n\r ]*=[\t\n\r ]*(["'])([A-Za-z][A-Za-z0-9._-]*)\2(?:[\t\n\r ]+standalone[\t\n\r ]*=[\t\n\r ]*(["'])(?:yes|no)\4)?[\t\n\r ]*\?>/;
  const label = declaration.exec(asAscii(bytes, PRESCAN_BYTES))?.[3];
  return notUtf16(encodingOf(label));
}

function notUtf16(encoding: string | undefined): string | undefined {
  return encoding === 'utf-16le' || encoding === 'utf-16be' ? 'utf-8' : encoding;
}

/**
 * The HTML standard's prescan, done with a real tokenizer: htmlparser2, the one linkedom parses
 * with. So only a real `<meta>` start tag counts. A `<meta>` written inside a comment, inside
 * another attribute's value, or as the text of `<title>`, `<script>`, `<style>` or
 * `<textarea>` is not a tag, and a quoted `>` does not end the tag it is in.
 *
 * Each `<meta>` is judged as the standard's prescan judges it: its `charset`, else a charset in
 * its `content` when its `http-equiv` is `content-type`; the first value of each attribute
 * name counts. A label that names no encoding moves on to the next `<meta>`. UTF-16 is read as
 * UTF-8, and x-user-defined as windows-1252, as the standard says.
 *
 * Only the first 1,024 bytes are read, as the standard's prescan reads them: a `<meta>` that
 * starts, or ends, after them is not read, because a tag cut short at the end is not emitted.
 */
function prescan(bytes: Uint8Array): string | undefined {
  let found: string | undefined;
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (found !== undefined || name !== 'meta') return;
        const pragma = attributes['http-equiv']?.toLowerCase() === 'content-type';
        let label: string | undefined;
        if (attributes.charset !== undefined) label = attributes.charset;
        else if (pragma && attributes.content !== undefined) {
          label = charsetInContent(attributes.content);
        }
        const encoding = notUtf16(encodingOf(label));
        if (encoding !== undefined) {
          found = encoding === 'x-user-defined' ? 'windows-1252' : encoding;
        }
      },
    },
    // Attribute values as written: the prescan decodes no character references.
    { decodeEntities: false },
  );
  parser.end(asAscii(bytes, PRESCAN_BYTES));
  return found;
}

/** The HTML standard's "extract a character encoding from a meta element", on its `content`. */
function charsetInContent(content: string): string | undefined {
  let at = 0;
  for (;;) {
    const found = content.toLowerCase().indexOf('charset', at);
    if (found === -1) return undefined;
    at = found + 'charset'.length;
    while (/[\t\n\f\r ]/.test(content[at] ?? '')) at += 1;
    if (content[at] !== '=') continue;
    at += 1;
    while (/[\t\n\f\r ]/.test(content[at] ?? '')) at += 1;
    const quote = content[at];
    if (quote === '"' || quote === "'") {
      const end = content.indexOf(quote, at + 1);
      return end === -1 ? undefined : content.slice(at + 1, end);
    }
    if (at >= content.length) return undefined;
    return /^[^\t\n\f\r ;]*/.exec(content.slice(at))?.[0];
  }
}
