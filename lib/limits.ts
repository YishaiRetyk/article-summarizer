/**
 * The limits of the summary route, in one place. Later issues add theirs here.
 * "Characters" are code points, as Postgres counts them in `char_length`.
 */

/** Spec 6.3: the longest URL, as typed and again after normalizing. */
export const MAX_URL_CHARS = 2_048;

/** Spec 6.5: redirect hops followed after the first request. A sixth is refused. */
export const MAX_REDIRECT_HOPS = 5;

/** Spec 6.5: for the whole chain, redirects and body included. */
export const FETCH_TIMEOUT_MS = 10_000;

/** Spec 6.5: 2 MB of decoded body. Above that the page is rejected, not truncated. */
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** Spec 6.6: the element cap. A document with more elements is unreadable. */
export const MAX_DOCUMENT_ELEMENTS = 50_000;

/**
 * How deep elements may nest before a document is unreadable. Not a number from the spec: it is
 * what makes the element cap bound the time, see `lib/extract/document-size.ts`. A browser does
 * not nest deeper either: Chrome's parser flattens everything below 512 levels.
 */
export const MAX_DOCUMENT_DEPTH = 512;

/** Spec 6.6: the floor. Shorter text is unreadable. */
export const MIN_TEXT_CHARS = 500;

/** Spec 6.6: longer text is cut at a paragraph boundary and flagged `truncated`. */
export const MAX_TEXT_CHARS = 30_000;

/** Spec 6.6: a longer title is cut, and ends with an ellipsis. */
export const MAX_TITLE_CHARS = 200;
