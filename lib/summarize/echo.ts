/**
 * The echo check (spec 6.7 step 1): made without the LLM, it fires when a word of the steer, four
 * letters or more, appears in the summary although no word of the article starts with the same
 * four letters. A steered summary it fires on has taken words from its steer.
 *
 * How words are split and compared:
 * - A word is a maximal run of letters (Unicode `\p{L}`) and the marks that sit on them
 *   (`\p{M}`, so Hebrew points and decomposed accents stay inside their word). Anything else,
 *   digits, apostrophes, hyphens, the Hebrew geresh and gershayim included, ends a word.
 * - Each word is compared in a folded form: NFC, lower-cased with the locale-independent
 *   `toLowerCase`, decomposed (NFD) with its marks removed (so "café" matches "cafe", and pointed
 *   Hebrew matches unpointed), and the final letter forms mapped to their ordinary forms (Hebrew
 *   ך ם ן ף ץ to כ מ נ פ צ, Greek ς to σ), so that a word's first four letters compare the same
 *   whether the word ends there or goes on.
 * - "Four letters or more" counts the folded word's letters, in code points.
 * - "Appears in the summary": the folded steer word is one of the folded words of the summary
 *   (the takeaway and the three key points), as a whole word.
 * - "A word of the article starts with the same four letters": some folded word of the article
 *   (its title and its text) has the folded steer word's first four letters as its own first
 *   four. An article word shorter than four letters starts with no four letters, so it never
 *   saves a steer word.
 *
 * Known limit (spec 17 item 11): Hebrew attaches prefixes (ו, ה, ב, ל, מ, ש, כ) to words, so a
 * steer word planted with a prefix in the summary is not the same whole word, and an article word
 * that has the steer word's letters only after a prefix does not start with them.
 */
import { ECHO_MIN_LETTERS } from '../limits';

const WORD = /\p{L}[\p{L}\p{M}]*/gu;
const MARKS = /\p{M}/gu;
const FINAL_FORMS: Record<string, string> = {
  ך: 'כ',
  ם: 'מ',
  ן: 'נ',
  ף: 'פ',
  ץ: 'צ',
  ς: 'σ',
};

/** One word in the form the check compares. */
export function foldWord(word: string): string {
  return word
    .normalize('NFC')
    .toLowerCase()
    .normalize('NFD')
    .replace(MARKS, '')
    .replace(/[ךםןףץς]/gu, (letter) => FINAL_FORMS[letter])
    .normalize('NFC');
}

/** The folded words of a text. */
export function words(text: string): string[] {
  return (text.match(WORD) ?? []).map(foldWord).filter((w) => w !== '');
}

const firstLetters = (word: string, n: number) => [...word].slice(0, n).join('');

export type EchoInput = {
  steer: string;
  summary: { takeaway: string; keyPoints: readonly string[] };
  article: { title: string; text: string };
};

/** The steer words the check fires on; empty when it does not fire. */
export function echoedWords({ steer, summary, article }: EchoInput): string[] {
  const summaryWords = new Set(words([summary.takeaway, ...summary.keyPoints].join('\n')));
  const articleStarts = new Set(
    words(`${article.title}\n${article.text}`)
      .filter((w) => [...w].length >= ECHO_MIN_LETTERS)
      .map((w) => firstLetters(w, ECHO_MIN_LETTERS)),
  );
  const fired = words(steer).filter(
    (w) =>
      [...w].length >= ECHO_MIN_LETTERS &&
      summaryWords.has(w) &&
      !articleStarts.has(firstLetters(w, ECHO_MIN_LETTERS)),
  );
  return [...new Set(fired)];
}

/** True when the steer counts as not applied: the summary has taken words from it. */
export function echoCheckFires(input: EchoInput): boolean {
  return echoedWords(input).length > 0;
}
