/**
 * The steer at the door (spec 6.4, 18 item 2) and its key.
 *
 * Order, as the spec reads:
 * 1. NFC.
 * 2. The refusal rules, judged on the NFC form BEFORE anything is trimmed or collapsed, so a line
 *    break is refused, never folded into a space, and a steer over 120 characters is refused even
 *    when spaces are part of what makes it long. Refused (`invalid_steer`): over 120 characters
 *    (code points); any control character (Unicode category Cc: C0, DEL and C1, which takes in
 *    the tab, the line feed, the carriage return and NEL); the line and paragraph separators
 *    U+2028 and U+2029, which are line breaks too; a bidi embedding, override or pop
 *    (U+202A to U+202E) or isolate (U+2066 to U+2069); `<`; `>`; `://`; `www.` in any case.
 * 3. Trimmed, and every run of whitespace collapsed to one space. Empty after that means no steer.
 *
 * The steer key is the normalized steer lower-cased with the locale-independent
 * `String.prototype.toLowerCase` and then put in NFC again, so the same steer always has the same
 * key whatever machine judges it. That is lower-casing, not case folding:
 * - Turkish: "I" becomes "i" and "İ" becomes "i" plus U+0307; the dotless "ı" stays "ı". So
 *   "ISTANBUL" and "istanbul" are the same steer, "ıstanbul" is another.
 * - German: "ẞ" becomes "ß", and "ß" stays "ß". So "STRAẞE" and "straße" are the same steer,
 *   "STRASSE" (which lower-cases to "strasse") is another.
 * - Greek: a capital sigma at the end of a word becomes the final "ς", elsewhere "σ" (the
 *   Final_Sigma rule of `toLowerCase`). So "ΟΔΟΣ" and "οδος" are the same steer.
 * - Hebrew has no case: the key is the steer itself.
 */
import { countCharacters } from '../characters';
import { MAX_STEER_CHARS } from '../limits';

export type SteerJudgement =
  /** No steer was sent, or it was empty after normalizing. */
  { ok: true; steer: null } | { ok: true; steer: { text: string; key: string } } | { ok: false };

const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/u;
const MARKUP_OR_LINK = /[<>]|:\/\/|www\./i;

export function judgeSteer(raw: string | undefined): SteerJudgement {
  if (raw === undefined) return { ok: true, steer: null };
  const nfc = raw.normalize('NFC');
  if (countCharacters(nfc) > MAX_STEER_CHARS) return { ok: false };
  if (CONTROL.test(nfc) || BIDI.test(nfc) || MARKUP_OR_LINK.test(nfc)) return { ok: false };
  const text = nfc.trim().replace(/\s+/gu, ' ');
  if (text === '') return { ok: true, steer: null };
  return { ok: true, steer: { text, key: steerKey(text) } };
}

/** The steer key of a normalized steer. */
export function steerKey(normalized: string): string {
  return normalized.toLowerCase().normalize('NFC');
}
