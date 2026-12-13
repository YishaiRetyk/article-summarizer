import 'server-only';

import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { countCharacters, firstCharacters } from '../characters';
import { MAX_TEXT_CHARS, MAX_TITLE_CHARS, MIN_TEXT_CHARS } from '../limits';
import { isOverTheElementCap } from './document-size';
import { xhtmlAsHtml } from './xhtml';

/** Extraction, spec 6.6. `chars` is the length of `text` in characters, after any cut. */
export type Extraction =
  | { ok: true; title: string; text: string; truncated: boolean; chars: number }
  | { ok: false; kind: 'unreadable' };

const UNREADABLE: Extraction = { ok: false, kind: 'unreadable' };

/** What stands between two paragraphs of the text. */
const PARAGRAPH_BREAK = '\n\n';

/**
 * Elements that start a paragraph of their own: those the HTML standard's rendering section
 * displays as blocks (`display: block`, `list-item` and the table displays), checked against
 * that list. The rest are part of the text around them.
 */
const BLOCK_ELEMENTS = new Set(
  (
    'address article aside blockquote caption center dd details dialog dir div dl dt fieldset ' +
    'figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr legend li listing main ' +
    'menu nav ol p plaintext pre search section summary table tbody td tfoot th thead tr ul xmp'
  ).split(' '),
);
/** Elements whose text is not the article's. */
const SKIPPED_ELEMENTS = new Set(['script', 'style', 'template']);

/**
 * From a page's HTML to the article's title and text; the HTML itself is used for nothing
 * else. `url` is the URL the page was fetched for: its host stands in for an empty title.
 * `mediaType` is the one the page was served as: a page served as `application/xhtml+xml` is
 * read as XHTML, its CDATA sections as text (see xhtml.ts).
 */
export function extractArticle(
  html: string,
  url: string,
  mediaType: 'text/html' | 'application/xhtml+xml' = 'text/html',
): Extraction {
  const host = new URL(url).hostname;
  const source = mediaType === 'application/xhtml+xml' ? xhtmlAsHtml(html) : html;
  if (source === null || isOverTheElementCap(source)) return UNREADABLE;

  let article: { title: string | null | undefined; content: Node | null | undefined } | null;
  try {
    const { document } = parseHTML(source);
    article = new Readability<Node>(document, { serializer: (node) => node }).parse();
  } catch {
    // Readability gives up on a document by throwing.
    return UNREADABLE;
  }
  if (!article?.content) return UNREADABLE;

  const { text, truncated } = fitToLimit(paragraphsOf(article.content));
  const chars = countCharacters(text);
  if (chars < MIN_TEXT_CHARS) return UNREADABLE;
  return { ok: true, title: titleFrom(article.title, host), text, truncated, chars };
}

/**
 * Rebuilds the paragraphs from the block elements of Readability's output: the text directly
 * inside each block, inline elements read through, whitespace collapsed. Exported for its test.
 */
export function paragraphsOf(content: Node): string[] {
  const paragraphs: string[] = [];
  let open = '';
  const close = () => {
    const paragraph = collapse(open);
    if (paragraph !== '') paragraphs.push(paragraph);
    open = '';
  };
  const walk = (node: Node) => {
    const name = node.nodeName.toLowerCase();
    if (name === '#text') open += node.nodeValue ?? '';
    else if (name === 'br') open += ' ';
    if (node.nodeType !== 1 || SKIPPED_ELEMENTS.has(name)) return;
    const isBlock = BLOCK_ELEMENTS.has(name);
    if (isBlock) close();
    node.childNodes.forEach(walk);
    if (isBlock) close();
  };
  walk(content);
  close();
  return paragraphs;
}

/**
 * One space for any run of whitespace, none at the ends. U+0000 goes: Postgres cannot store it.
 * A lone surrogate becomes U+FFFD, so the title and every paragraph are well-formed before any
 * cut, and the cuts, by code point and by grapheme, keep them so.
 */
function collapse(text: string): string {
  return text.replaceAll('\u0000', '').toWellFormed().replace(/\s+/g, ' ').trim();
}

/**
 * Spec 6.6: text over 30,000 characters is cut at a paragraph boundary, keeping the start. When
 * the complete paragraphs that fit come to under the floor (the page is one enormous block),
 * the next paragraph is cut at a word boundary instead, because a cut at the only earlier
 * paragraph boundary would leave less than the floor.
 */
function fitToLimit(paragraphs: string[]): { text: string; truncated: boolean } {
  const whole = paragraphs.join(PARAGRAPH_BREAK);
  if (countCharacters(whole) <= MAX_TEXT_CHARS) return { text: whole, truncated: false };

  const kept: string[] = [];
  let chars = 0;
  const separator = () => (kept.length > 0 ? PARAGRAPH_BREAK.length : 0);
  for (const paragraph of paragraphs) {
    const length = separator() + countCharacters(paragraph);
    if (chars + length > MAX_TEXT_CHARS) break;
    chars += length;
    kept.push(paragraph);
  }
  if (chars < MIN_TEXT_CHARS) {
    kept.push(cutAtWordBoundary(paragraphs[kept.length], MAX_TEXT_CHARS - chars - separator()));
  }
  return { text: kept.join(PARAGRAPH_BREAK), truncated: true };
}

const WORDS = new Intl.Segmenter('und', { granularity: 'word' });
const GRAPHEMES = new Intl.Segmenter('und', { granularity: 'grapheme' });
/** How far past the limit the segmenter is shown, so it can tell whether the limit is a boundary. */
const LOOKAHEAD = 1_000;

/**
 * The start of `paragraph`, at most `limit` characters, cut at its last word boundary within
 * the limit, a boundary exactly at the limit included. Word boundaries are Unicode's
 * (UAX #29, with ICU's dictionaries for scripts written without spaces, such as Thai, Chinese
 * and Japanese), found by `Intl.Segmenter`, not only spaces. With no word boundary within the
 * limit, the cut is at the last character boundary within it (a grapheme cluster's, so a
 * surrogate pair, or a letter and its combining marks, is never parted). The whitespace,
 * zero-width spaces included, left at the end of the cut goes.
 */
function cutAtWordBoundary(paragraph: string, limit: number): string {
  const end = firstCharacters(paragraph, limit).length; // in UTF-16 units, as Segmenter counts
  const window = paragraph.slice(0, end + LOOKAHEAD);
  const cut = lastBoundary(WORDS, window, end) ?? lastBoundary(GRAPHEMES, window, end) ?? end;
  return paragraph.slice(0, cut).replace(/[\s\u200B]+$/u, '');
}

/** The last boundary of `segmenter` in `text` after the start and at or before `end`. */
function lastBoundary(segmenter: Intl.Segmenter, text: string, end: number): number | undefined {
  let last: number | undefined;
  for (const { index, segment } of segmenter.segment(text)) {
    const after = index + segment.length;
    if (after > end) break;
    last = after;
  }
  return last;
}

/**
 * Readability's title, whitespace collapsed, cut to 200 characters with an ellipsis; the URL's
 * host if empty. Never a reason to refuse the page.
 */
function titleFrom(readabilityTitle: string | null | undefined, host: string): string {
  const title = collapse(readabilityTitle ?? '') || host;
  if (countCharacters(title) <= MAX_TITLE_CHARS) return title;
  return `${firstCharacters(title, MAX_TITLE_CHARS - 1).trimEnd()}…`;
}
