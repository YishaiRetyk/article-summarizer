// Where a summary that a submission returned goes in the list (spec 11.5, 18 item 14).
import type { Mark, MarkStore } from './marks';
import type { SummaryStore } from './store';
import { compareSummaries, parseSummary } from './summary';

/**
 * Puts the row into the list through the store's one parser and upsert, and marks it:
 * - a row this submission saved (201) is `new`;
 * - a row already saved (200) is a hit, highlighted in place (`hit`), unless it is older than
 *   every row loaded so far: then it is put at the top for the visit (`pin`, "saved earlier"),
 *   and "Show older" will not show it a second time.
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
  let mark: Mark = 'new';
  if (!created) {
    const pinned = marks.getSnapshot().pinned;
    const rows = store.getSnapshot();
    const held = rows.some((s) => s.id === row.id);
    const lastInOrder = rows.filter((s) => !pinned.includes(s.id)).at(-1);
    const olderThanLoaded = !held && !!lastInOrder && compareSummaries(row, lastInOrder) > 0;
    mark = olderThanLoaded ? 'pin' : 'hit';
  }
  store.upsert([raw]);
  marks.mark(row.id, mark);
  return mark;
}
