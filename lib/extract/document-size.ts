import 'server-only';

import { Parser } from 'htmlparser2';
import { MAX_DOCUMENT_DEPTH, MAX_DOCUMENT_ELEMENTS } from '../limits';

/**
 * The element cap of spec 6.6, applied before the document is built. The HTML is read once by
 * htmlparser2, the tokenizer linkedom itself parses with, counting elements and how deep they
 * nest and stopping at the first one over. So the count is linkedom's own, and a document over
 * the cap costs one pass over its text and no tree.
 *
 * Readability's `maxElemsToParse` cannot do this: it counts with `getElementsByTagName('*')`,
 * which linkedom 0.18.15 answers with nothing, so it never fires.
 *
 * Depth is limited too, because elements alone do not bound the time: 50,000 `<div>`s nested
 * in one chain took a minute in Readability 0.6.0 and ended in a stack overflow. Within both
 * limits the slowest shapes found took 5 to 7 s.
 */
export function isOverTheElementCap(html: string): boolean {
  let elements = 0;
  let depth = 0;
  const parser = new Parser({
    onopentag() {
      elements += 1;
      depth += 1;
      if (elements > MAX_DOCUMENT_ELEMENTS || depth > MAX_DOCUMENT_DEPTH) throw OVER;
    },
    onclosetag() {
      depth -= 1;
    },
  });
  try {
    parser.end(html);
    return false;
  } catch (thrown) {
    if (thrown === OVER) return true;
    throw thrown;
  }
}

/** Thrown out of the tokenizer to stop it; never leaves this file. */
const OVER = new Error('over the element cap');
