import 'server-only';

import { Parser } from 'htmlparser2';
import { MAX_DOCUMENT_DEPTH, MAX_DOCUMENT_ELEMENTS } from '../limits';

/*
 * The rules by which htmlparser2 10.1.0, in its HTML mode, reads a tree differently from XML,
 * copied from its Parser: the elements it never leaves open, the elements whose content is
 * text, and the elements an opening tag closes when one of them is the current element.
 * linkedom parses with that mode, so the HTML written below is read by these rules.
 */
const VOID_ELEMENTS = new Set(
  (
    'area base basefont br col command embed frame hr img input isindex keygen link meta ' +
    'param source track wbr'
  ).split(' '),
);
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title', 'xmp']);
const P = ['p'];
const FORM = ['input', 'option', 'optgroup', 'select', 'button', 'datalist', 'textarea'];
const OPEN_IMPLIES_CLOSE = new Map<string, Set<string>>(
  Object.entries({
    tr: ['tr', 'th', 'td'],
    th: ['th'],
    td: ['thead', 'th', 'td'],
    body: ['head', 'link', 'script'],
    li: ['li'],
    option: ['option'],
    optgroup: ['optgroup', 'option'],
    dd: ['dd', 'dt'],
    dt: ['dd', 'dt'],
    rt: ['rt', 'rp'],
    rp: ['rt', 'rp'],
    tbody: ['thead', 'tbody'],
    tfoot: ['thead', 'tbody'],
    ...Object.fromEntries(
      ['select', 'input', 'output', 'button', 'datalist', 'textarea'].map((name) => [name, FORM]),
    ),
    ...Object.fromEntries(
      (
        'p h1 h2 h3 h4 h5 h6 address article aside blockquote details div dl fieldset ' +
        'figcaption figure footer form header hr main nav ol pre section table ul'
      )
        .split(' ')
        .map((name) => [name, P]),
    ),
  }).map(([name, closes]) => [name, new Set(closes)]),
);

/** An element of the XML reading, and whether the HTML written for it is still open. */
type Open = { name: string; written: 'open' | 'closed' | 'none' };

/**
 * Rewrites a page served as `application/xhtml+xml` as the HTML its XML means, so that the
 * HTML parse that follows (linkedom, then Readability, which need an HTML document) builds the
 * tree an XML parser would, as far as HTML can hold it.
 *
 * The page is read once by htmlparser2 in XML mode, an XML-aware tokenizer that builds no tree,
 * and written out again event by event:
 *
 * - The caps of spec 6.6 are judged on this XML reading, the page as served: the rewrite stops
 *   at the first element over 12,000 or deeper than 64 (null). A self-closing `<div/>` is one
 *   element that closes, not a level.
 * - A CDATA section is text: its content is written with `&`, `<` and `>` escaped. XML does not
 *   nest sections, so a section ends at its first `]]>`; each of several sections is its own
 *   text. Only a real section counts: `<![CDATA[` inside a comment or an attribute value is not
 *   one, as the tokenizer reads it.
 * - Every element is written with an end tag, unless HTML has already closed it: a void
 *   element, or one that an opening tag closed (a `<div>` closes the `<p>` it opens in). So HTML
 *   never meets a stray end tag, which it would make into an element of its own (`</p>` is an
 *   empty `<p>`, `</br>` a `<br>`). The content of an element HTML reads as text (`<script>`,
 *   `<style>`, `<title>`, `<textarea>`, `<xmp>`) is written as its text alone.
 *   So the tree linkedom builds has no element and no level the XML reading did not count.
 * - Text and attribute values keep their character references as written, for the HTML parse
 *   to decode; a `<` in text is escaped, so no text can end a `<script>` early or become a tag.
 * - Comments and the XML declaration are dropped; a DOCTYPE is kept.
 */
export function xhtmlAsHtml(xhtml: string): string | null {
  const out: string[] = [];
  let elements = 0;
  let inCdata = false;
  /** The XML reading's open elements, outermost first. */
  const xml: Open[] = [];
  /** The HTML reading's open elements, as htmlparser2 will hold them, outermost first. */
  const html: Open[] = [];
  /** How many of the open XML elements are inside one HTML reads as text. */
  let inRawText = 0;

  const parser = new Parser(
    {
      onopentag(original, attributes) {
        elements += 1;
        if (elements > MAX_DOCUMENT_ELEMENTS || xml.length + 1 > MAX_DOCUMENT_DEPTH) throw OVER;
        const name = original.toLowerCase();
        const element: Open = { name, written: 'none' };
        xml.push(element);
        if (inRawText > 0) {
          inRawText += 1; // text to HTML: not written
          return;
        }
        const closes = OPEN_IMPLIES_CLOSE.get(name);
        while (closes !== undefined && html.length > 0 && closes.has(html[html.length - 1].name)) {
          (html.pop() as Open).written = 'closed';
        }
        const written = Object.entries(attributes)
          .map(([attribute, value]) => ` ${attribute}="${value.replaceAll('"', '&quot;')}"`)
          .join('');
        out.push(`<${name}${written}>`);
        if (VOID_ELEMENTS.has(name)) return;
        element.written = 'open';
        html.push(element);
        if (RAW_TEXT_ELEMENTS.has(name)) inRawText = 1;
      },
      onclosetag() {
        const element = xml.pop() as Open;
        if (inRawText > 0) inRawText -= 1;
        if (element.written !== 'open') return;
        // Everything opened inside it has been closed by now, so it is HTML's current element
        // and this end tag closes it and nothing else.
        html.pop();
        out.push(`</${element.name}>`);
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
