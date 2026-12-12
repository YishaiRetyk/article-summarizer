import { countCharacters } from '../characters';
import {
  KEY_POINT_COUNT,
  MAX_ANSWER_CHARS,
  MAX_KEY_POINT_CHARS,
  MAX_TAKEAWAY_CHARS,
  MIN_RTL_SHARE_PER_FIELD,
} from './limits';

/** The current two-letter codes of ISO 639-1. */
const ISO_639_1 = new Set(
  (
    'aa ab ae af ak am an ar as av ay az ba be bg bi bm bn bo br bs ca ce ch co cr cs cu cv cy ' +
    'da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht ' +
    'hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky ' +
    'la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny ' +
    'oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss ' +
    'st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo ' +
    'za zh zu'
  ).split(' '),
);

/**
 * The codes of languages written right to left: the page's own list (spec 11.3) and the other
 * ISO 639-1 languages whose usual script is right to left.
 */
const RTL_LANGUAGES = new Set(['ar', 'dv', 'fa', 'he', 'ps', 'sd', 'ug', 'ur', 'yi']);

const LETTER = /\p{L}/gu;
/** Letters of the scripts written right to left. */
const RTL_LETTER =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}]/u;

/**
 * A NUL character, which Postgres cannot store in `text`, or a surrogate that is not half of a
 * pair, which is not a Unicode character at all (issue #28). Either makes an output invalid.
 */
const UNSTORABLE = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** True when the text holds a NUL or an unpaired surrogate. */
export function hasUnstorableText(value: string): boolean {
  return UNSTORABLE.test(value);
}

/** The share of a string's letters that are right to left; 0 when it has no letters. */
function rtlShare(value: string): number {
  const letters = value.match(LETTER) ?? [];
  if (letters.length === 0) return 0;
  return letters.filter((letter) => RTL_LETTER.test(letter)).length / letters.length;
}

export function isRtlLanguage(code: string): boolean {
  return RTL_LANGUAGES.has(code);
}

/** True when most letters of the text are right to left (spec 8.3 rule 4). */
export function isRtlText(text: string): boolean {
  return rtlShare(text) > 0.5;
}

/** A summary that has passed every rule of spec 8.3. */
export type ValidSummary = {
  language: string;
  takeaway: string;
  keyPoints: readonly [string, string, string];
  /** The model's flag. Meaningful only when a steer was sent; ignored otherwise (spec 6.7). */
  steerApplied: boolean;
};

export type SummaryValidation =
  { ok: true; summary: ValidSummary } | { ok: false; rule: 1 | 2 | 3 | 4 | 5 | 6 };

const FIELDS = ['key_points', 'language', 'steer_applied', 'takeaway'];

function withinLength(value: unknown, max: number): value is string {
  if (typeof value !== 'string') return false;
  const length = countCharacters(value);
  return length >= 1 && length <= max;
}

/**
 * Spec 8.3. `output` is the provider's parsed JSON; `articleText` the text the summary was made
 * from. An over-long field is rejected, never clipped. Lengths are counted in code points.
 */
export function validateSummary(output: unknown, articleText: string): SummaryValidation {
  // 1. Exactly the four fields.
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return { ok: false, rule: 1 };
  }
  const fields = Object.keys(output).sort();
  if (fields.length !== FIELDS.length || fields.some((field, i) => field !== FIELDS[i])) {
    return { ok: false, rule: 1 };
  }
  const { language, steer_applied, takeaway, key_points } = output as Record<string, unknown>;

  // 2. A real two-letter ISO 639-1 code, and a boolean.
  if (typeof language !== 'string' || !ISO_639_1.has(language)) return { ok: false, rule: 2 };
  if (typeof steer_applied !== 'boolean') return { ok: false, rule: 2 };

  // 3. The lengths.
  if (!withinLength(takeaway, MAX_TAKEAWAY_CHARS)) return { ok: false, rule: 3 };
  if (
    !Array.isArray(key_points) ||
    key_points.length !== KEY_POINT_COUNT ||
    !key_points.every((point) => withinLength(point, MAX_KEY_POINT_CHARS))
  ) {
    return { ok: false, rule: 3 };
  }
  const keyPoints = key_points as [string, string, string];

  // 4. A right-to-left code if and only if most letters of the article are right to left.
  const rtlArticle = isRtlText(articleText);
  if (isRtlLanguage(language) !== rtlArticle) return { ok: false, rule: 4 };

  // 5. In a right-to-left article, every field holds at least 15% right-to-left letters.
  if (rtlArticle && [takeaway, ...keyPoints].some((f) => rtlShare(f) < MIN_RTL_SHARE_PER_FIELD)) {
    return { ok: false, rule: 5 };
  }

  // 6. No field holds a NUL or an unpaired surrogate, which the save could not store.
  if ([takeaway, ...keyPoints].some(hasUnstorableText)) return { ok: false, rule: 6 };

  return {
    ok: true,
    summary: {
      language,
      takeaway,
      keyPoints: [keyPoints[0], keyPoints[1], keyPoints[2]],
      steerApplied: steer_applied,
    },
  };
}

/**
 * An answer that has passed every rule of spec 8.4. An unanswered result has no answer: when
 * the model says the article does not answer, its text is discarded (spec 7.1).
 */
export type ValidAnswer =
  { answered: true; language: string; text: string } | { answered: false; language: string };

export type AnswerValidation = { ok: true; answer: ValidAnswer } | { ok: false };

const ANSWER_FIELDS = ['answer', 'answered', 'language'];
const ANSWER_LANGUAGE = /^[a-z]{2,3}$/;

/**
 * Spec 8.4. `output` is the provider's parsed JSON; `question` the normalized question. The script
 * of the answer itself is not tested: a correct English answer about a Hebrew article can be half
 * Hebrew letters, because names are copied in the article's letters.
 */
export function validateAnswer(output: unknown, question: string): AnswerValidation {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return { ok: false };
  const fields = Object.keys(output).sort();
  if (fields.length !== 3 || fields.some((field, i) => field !== ANSWER_FIELDS[i])) {
    return { ok: false };
  }
  const { language, answered, answer } = output as Record<string, unknown>;
  if (typeof language !== 'string' || !ANSWER_LANGUAGE.test(language)) return { ok: false };
  if (typeof answered !== 'boolean') return { ok: false };
  if (typeof answer !== 'string' || countCharacters(answer) > MAX_ANSWER_CHARS) {
    return { ok: false };
  }
  // A NUL or an unpaired surrogate, answered or not (issue #28).
  if (hasUnstorableText(answer)) return { ok: false };
  // A blank answer counts as empty.
  if (answered && answer.trim() === '') return { ok: false };
  // A right-to-left code when the question is not in a right-to-left script, or the reverse.
  if (isRtlLanguage(language) !== isRtlText(question)) return { ok: false };

  return {
    ok: true,
    answer: answered ? { answered: true, language, text: answer } : { answered: false, language },
  };
}
