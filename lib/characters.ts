/**
 * Counting and cutting by characters. A character here is a code point, which is what Postgres
 * counts in `char_length`; a string's `length` counts an emoji as two.
 */

export function countCharacters(text: string): number {
  return text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '_').length;
}

/** The first `limit` characters of `text`, never splitting a pair. */
export function firstCharacters(text: string, limit: number): string {
  return new RegExp(`^.{0,${limit}}`, 'su').exec(text)?.[0] ?? '';
}
