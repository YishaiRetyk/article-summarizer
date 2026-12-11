/**
 * Counting and cutting by characters. A character here is a code point, which is what Postgres
 * counts in `char_length`; a string's `length` counts an emoji as two.
 */

/** Whether a character starts at `index` and takes two UTF-16 units. */
function isPairAt(text: string, index: number): boolean {
  const first = text.charCodeAt(index);
  if (first < 0xd800 || first > 0xdbff) return false;
  const second = text.charCodeAt(index + 1);
  return second >= 0xdc00 && second <= 0xdfff;
}

export function countCharacters(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += isPairAt(text, index) ? 2 : 1) count += 1;
  return count;
}

/** The first `limit` characters of `text`, never splitting a pair. */
export function firstCharacters(text: string, limit: number): string {
  let count = 0;
  let index = 0;
  while (index < text.length && count < limit) {
    index += isPairAt(text, index) ? 2 : 1;
    count += 1;
  }
  return text.slice(0, index);
}
