// The follow-ups of the page (spec 11.4): one per row, keyed by row id, held only in the page's
// memory. Nothing is written to storage, so a reload clears every answer; a list update cannot,
// because this store is not the list's.

export type Follow =
  /** Waiting for the route. `slow` after 10 s. */
  | { s: 'waiting'; question: string; slow: boolean }
  /** An answer, or `text: null` when the article does not answer. `language` is the question's. */
  | { s: 'answered'; question: string; language: string; text: string | null }
  /**
   * A failure, shown under the field with the question back in it. `invalid` marks the field.
   * `refused`: a regional refusal (spec 7.3), whose sentence takes the place of the field, since
   * after it every ask field is hidden for the visit (spec 11.4).
   */
  | { s: 'failed'; question: string; message: string; invalid: boolean; refused?: true };

export type AnswerStore = {
  get(id: string): Follow | undefined;
  /** Sets one row's follow-up; undefined takes it away (the row is idle again). */
  set(id: string, follow: Follow | undefined): void;
  subscribe(listener: () => void): () => void;
};

export function createAnswerStore(): AnswerStore {
  const follows = new Map<string, Follow>();
  const listeners = new Set<() => void>();
  return {
    get: (id) => follows.get(id),
    set(id, follow) {
      if (follow === undefined) follows.delete(id);
      else follows.set(id, follow);
      listeners.forEach((l) => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The follow-ups on the page. */
export const pageAnswers = createAnswerStore();
