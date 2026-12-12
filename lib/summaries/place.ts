// Where a summary that a submission returned goes in the list (spec 11.5, 18 item 14).
import type { Mark, MarkStore } from './marks';
import type { SummaryStore } from './store';
import { compareSummaries, parseSummary } from './summary';

/**
 * Marks the row a submission returned, after the row parser:
 * - a row this submission saved (201) is `new`, put into the list through the store's upsert;
 * - a row already saved (200) is a hit, highlighted in place (`hit`), unless it is older than
 *   every row loaded so far: then it is pinned at the top for the visit (`pin`, "saved earlier").
 *   A pinned row is held by the marks, not the store, so the store's rows stay one unbroken run
 *   of the table, and "Show older" does not show it a second time when it reaches its place.
 * Returns the mark, or null for a row the parser refuses.
 */
export function placeSubmitted(
  raw: unknown,
  created: boolean,
  store: SummaryStore,
  marks: MarkStore,
): Mark | null {
  const row = parseSummary(raw);
  if (!row) return null;
  if (!created) {
    const rows = store.getSnapshot();
    const held = rows.some((s) => s.id === row.id);
    const last = rows.at(-1);
    if (!held && last && compareSummaries(row, last) > 0) {
      marks.pin(row);
      return 'pin';
    }
  }
  store.upsert([raw]);
  const mark = created ? 'new' : 'hit';
  marks.mark(row.id, mark);
  return mark;
}
