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
/**
 * Spec 6.6: the element cap, and how deep elements may nest. A document over either is
 * unreadable. Both were set by measurement, so that the slowest document found within them
 * takes about 2 s to extract, the budget of spec 6.10 (see lib/extract/document-size.ts and
 * spec section 19). Extraction cannot be interrupted, so these caps are what hold that budget.
 */
export const MAX_DOCUMENT_ELEMENTS = 12_000;
export const MAX_DOCUMENT_DEPTH = 64;
/** Spec 6.6: the floor. Shorter text is unreadable. */
export const MIN_TEXT_CHARS = 500;
/** Spec 6.6: longer text is cut at a paragraph boundary and flagged `truncated`. */
export const MAX_TEXT_CHARS = 30_000;
/** Spec 6.6: a longer title is cut, and ends with an ellipsis. */
export const MAX_TITLE_CHARS = 200;
/** Spec 6.4: the longest steer, in characters (code points), after NFC. */
export const MAX_STEER_CHARS = 120;
/** Spec 6.2 step 5 and 9.4: the most steered rows one URL may have. */
export const MAX_STEERED_ROWS = 5;
/** Spec 6.7: the shortest steer word the echo check looks at, in letters. */
export const ECHO_MIN_LETTERS = 4;
/** Spec 7.1 step 2: the longest question, in characters (code points), after NFC. */
export const MAX_QUESTION_CHARS = 300;
