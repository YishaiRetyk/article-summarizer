// What a submission marks in the list (spec 11.3, 11.5, 18 item 14): the row it made (`new`), the
// row it found (`hit`, "already summarized"), or a row older than the loaded ones (`pin`, "saved
// earlier"), which is put at the top and stays there for the visit. Only the latest submission's
// mark is current; pinned rows keep their place and their tag.
//
// A pinned row is held here, not in the list's store: the store's rows are one unbroken run of the
// table from its newest row down (lib/summaries/summary.ts, mergeFirstPage), and a row far older
// than the rest would break that.
import type { Summary } from './summary';

export type Mark = 'new' | 'hit' | 'pin';

export type Marks = {
  readonly current: { readonly id: string; readonly mark: Mark } | null;
  /** Pinned rows, newest pin first. */
  readonly pinned: readonly Summary[];
};

export type MarkStore = {
  getSnapshot(): Marks;
  subscribe(listener: () => void): () => void;
  /** Marks a row the list holds. */
  mark(id: string, mark: 'new' | 'hit'): void;
  /** Pins a row the list does not hold, for the rest of the visit. */
  pin(row: Summary): void;
};

export const NO_MARKS: Marks = { current: null, pinned: [] };

export function createMarkStore(): MarkStore {
  let marks = NO_MARKS;
  const listeners = new Set<() => void>();
  const set = (next: Marks) => {
    marks = next;
    listeners.forEach((l) => l());
  };
  return {
    getSnapshot: () => marks,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    mark(id, mark) {
      set({ current: { id, mark }, pinned: marks.pinned });
    },
    pin(row) {
      const pinned = marks.pinned.some((p) => p.id === row.id)
        ? marks.pinned
        : [row, ...marks.pinned];
      set({ current: { id: row.id, mark: 'pin' }, pinned });
    },
  };
}

/** A row's mark: the current one if it is this row's, else `pin` for a pinned row. */
export function markOf(marks: Marks, id: string): Mark | null {
  if (marks.current?.id === id) return marks.current.mark;
  return marks.pinned.some((p) => p.id === id) ? 'pin' : null;
}

/** The marks on the page. */
export const pageMarks = createMarkStore();
