// What a submission marks in the list (spec 11.3, 11.5, 18 item 14): the row it made (`new`), the
// row it found (`hit`, "already summarized"), or a row older than the loaded ones (`pin`, "saved
// earlier"), which is put at the top and stays there for the visit. Only the latest submission's
// mark is current; pinned rows keep their place and their tag.

export type Mark = 'new' | 'hit' | 'pin';

export type Marks = {
  readonly current: { readonly id: string; readonly mark: Mark } | null;
  /** Pinned rows, newest pin first. */
  readonly pinned: readonly string[];
};

export type MarkStore = {
  getSnapshot(): Marks;
  subscribe(listener: () => void): () => void;
  mark(id: string, mark: Mark): void;
};

export const NO_MARKS: Marks = { current: null, pinned: [] };

export function createMarkStore(): MarkStore {
  let marks = NO_MARKS;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => marks,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    mark(id, mark) {
      const pinned =
        mark === 'pin' && !marks.pinned.includes(id) ? [id, ...marks.pinned] : marks.pinned;
      marks = { current: { id, mark }, pinned };
      listeners.forEach((l) => l());
    },
  };
}

/** A row's mark: the current one if it is this row's, else `pin` for a pinned row. */
export function markOf(marks: Marks, id: string): Mark | null {
  if (marks.current?.id === id) return marks.current.mark;
  return marks.pinned.includes(id) ? 'pin' : null;
}

/** The marks on the page. */
export const pageMarks = createMarkStore();
