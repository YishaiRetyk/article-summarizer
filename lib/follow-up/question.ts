/**
 * The question at the door (spec 7.1 step 2, 18 items 2 and 3). Normalized like a steer: NFC,
 * then the refusal rules judged BEFORE anything is trimmed or collapsed, so a line break is
 * refused, never folded into a space; then trimmed, with every run of whitespace collapsed to one
 * space. Refused (`invalid_question`): empty after that, over 300 characters (code points), or
 * holding a line break or another control character (Unicode category Cc, which takes in the tab,
 * the line feed, the carriage return and NEL, and the line and paragraph separators U+2028 and
 * U+2029). Angle brackets and links are allowed: a question is never shown publicly, and the
 * prompt builder strips the markers.
 */
import { countCharacters } from '../characters';
import { MAX_QUESTION_CHARS } from '../limits';

export type QuestionJudgement = { ok: true; question: string } | { ok: false };

const CONTROL = /[\p{Cc}\u2028\u2029]/u;

export function judgeQuestion(raw: string): QuestionJudgement {
  const nfc = raw.normalize('NFC');
  if (countCharacters(nfc) > MAX_QUESTION_CHARS || CONTROL.test(nfc)) return { ok: false };
  const question = nfc.trim().replace(/\s+/gu, ' ');
  if (question === '') return { ok: false };
  return { ok: true, question };
}
