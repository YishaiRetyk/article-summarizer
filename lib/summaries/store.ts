// The page's list of summaries, keyed by row id (spec 9.6). Every way a row arrives goes through
// `upsert`: the row parser, then the upsert by id. A payload the parser refuses is dropped.
import { parseSummary, upsertById, type Summary } from './summary';

export type SummaryStore = {
  getSnapshot(): Summary[];
  subscribe(listener: () => void): () => void;
  /** Parses each raw row, drops what fails, upserts the rest. Returns the rows that parsed. */
  upsert(raws: readonly unknown[]): Summary[];
};

const NONE: Summary[] = [];

export function createSummaryStore(): SummaryStore {
  let rows = NONE;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => rows,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    upsert(raws) {
      const parsed = raws.map(parseSummary).filter((s): s is Summary => s !== null);
      const next = upsertById(rows, parsed);
      if (next !== rows) {
        rows = next;
        listeners.forEach((l) => l());
      }
      return parsed;
    },
  };
}

/** The list on the page. */
export const pageSummaries = createSummaryStore();

/**
 * Puts one raw summary, such as the one a POST response carries (issue #5), into the page's list
 * through the same parser and upsert as every other row. Returns the parsed row, or null.
 */
export function upsertSummary(raw: unknown, store: SummaryStore = pageSummaries): Summary | null {
  return store.upsert([raw])[0] ?? null;
}
