import 'server-only';

import { Parser } from 'htmlparser2';
import { MAX_DOCUMENT_ELEMENTS } from '../limits';

/** HTML's void elements: written with no end tag, which HTML would read as another start. */
const VOID_ELEMENTS = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' '),
);

/**
 * Rewrites a page served as `application/xhtml+xml` as the HTML its XML means, so that the
 * HTML parse that follows (linkedom, then Readability, which need an HTML document) builds the
 * tree an XML parser would.
 *
 * The page is read once by htmlparser2 in XML mode, an XML-aware tokenizer that builds no tree,
 * and written out again event by event:
 *
 * - A CDATA section is text: its content is written with `&`, `<` and `>` escaped. XML does not
 *   nest sections, so a section ends at its first `]]>`; each of several sections is its own
 *   text. Only a real section counts: `<![CDATA[` inside a comment or an attribute value is not
 *   one, as the tokenizer reads it.
 * - Every element is written with an explicit end tag, so a self-closing `<span/>` closes, and
 *   HTML's void elements get none. Text and attribute values keep their character references
 *   as written, for the HTML parse to decode; a `<` in text is escaped, so no text can end a
 *   `<script>` early or become a tag.
 * - Comments and the XML declaration are dropped; a DOCTYPE is kept.
 *
 * Elements are counted as they are written, and the rewrite stops at the first over the cap
 * (null), so an oversized page costs one pass over its text and no tree. The caps are then
 * applied to the HTML written, before linkedom builds anything, as for any page.
 */
export function xhtmlAsHtml(xhtml: string): string | null {
  const out: string[] = [];
  let elements = 0;
  let inCdata = false;
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        elements += 1;
        if (elements > MAX_DOCUMENT_ELEMENTS) throw OVER;
        const written = Object.entries(attributes)
          .map(([attribute, value]) => ` ${attribute}="${value.replaceAll('"', '&quot;')}"`)
          .join('');
        out.push(`<${name}${written}>`);
      },
      onclosetag(name) {
        if (!VOID_ELEMENTS.has(name.toLowerCase())) out.push(`</${name}>`);
      },
      ontext(text) {
        out.push(inCdata ? escapeText(text) : text.replaceAll('<', '&lt;'));
      },
      oncdatastart() {
        inCdata = true;
      },
      oncdataend() {
        inCdata = false;
      },
      onprocessinginstruction(name, data) {
        if (name.toLowerCase() === '!doctype') out.push(`<${data}>`);
      },
    },
    // CDATA is recognized in XML mode. References are left as written for the HTML parse.
    { xmlMode: true, decodeEntities: false },
  );
  try {
    parser.end(xhtml);
  } catch (thrown) {
    if (thrown === OVER) return null;
    throw thrown;
  }
  return out.join('');
}

function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** Thrown out of the tokenizer to stop it; never leaves this file. */
const OVER = new Error('over the element cap');
