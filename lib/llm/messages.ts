import { firstCharacters } from '../characters';
import { MAX_PROMPT_TITLE_CHARS } from './limits';
import {
  SUMMARY_SCHEMA,
  SUMMARY_SYSTEM_INSTRUCTION,
  SUMMARY_USER_MESSAGE_NO_STEER,
  SUMMARY_USER_MESSAGE_WITH_STEER,
} from './prompts';
import type { SummaryInput, SummaryRequest } from './provider';

/** Spec 8.2: the markers the prompts use, removed from anything that goes into one. */
const MARKERS = /<\/?(?:article|steer|question)>/gi;
/** Spec 8.2: a straight double quote between two Hebrew letters. */
const HEBREW_QUOTE = /(?<=[א-ת])"(?=[א-ת])/g;
/** U+05F4 HEBREW PUNCTUATION GERSHAYIM. */
const GERSHAYIM = '״';

/**
 * The first two preparation steps of spec 8.2, for the title, the text, the steer or the
 * question. Markers are removed until none is left, so `<arti<article>cle>` cannot leave one
 * behind; case is ignored, as the model would read `<ARTICLE>` as a marker too.
 */
export function prepareForPrompt(value: string): string {
  let prepared = value;
  for (;;) {
    const stripped = prepared.replace(MARKERS, '');
    if (stripped === prepared) break;
    prepared = stripped;
  }
  return prepared.replace(HEBREW_QUOTE, GERSHAYIM);
}

/** The third step of spec 8.2: the title, prepared, then cut to 200 characters. */
export function prepareTitle(title: string): string {
  return firstCharacters(prepareForPrompt(title), MAX_PROMPT_TITLE_CHARS);
}

/**
 * The messages of Appendix A.1 and A.2 for one summary. A steer that is absent or empty gives the
 * no-steer form. The bracketed part of the template is kept, without its brackets, only when the
 * text was truncated; otherwise it goes, with the blank line after it in the steered form.
 */
export function buildSummaryRequest(input: SummaryInput): SummaryRequest {
  const steer = input.steer === undefined ? '' : prepareForPrompt(input.steer);
  const template = steer === '' ? SUMMARY_USER_MESSAGE_NO_STEER : SUMMARY_USER_MESSAGE_WITH_STEER;
  const values: Record<string, string> = {
    title: prepareTitle(input.title ?? ''),
    text: prepareForPrompt(input.text),
    steer,
  };

  const userMessage = template
    .replace(/\[([^\]]*)\](\n\n)?/, (_match, line: string, blank: string | undefined) =>
      input.truncated ? `${line}${blank ?? ''}` : '',
    )
    // One pass, so a placeholder inside the article's own text is never filled in.
    .replace(/\{(title|text|steer)\}/g, (_match, name: string) => values[name]);

  return { systemInstruction: SUMMARY_SYSTEM_INSTRUCTION, userMessage, schema: SUMMARY_SCHEMA };
}
