// The status plate above the list (spec 11.5): what the page says about a submission, and the
// link it is about. The form writes it; the plate reads it.

export type Plate = {
  /** '' is an empty plate, which takes no room but stays in the page as a live region. */
  tone: '' | 'busy' | 'ok' | 'fail';
  message: string;
  /** The link the message is about, shown on its own line. */
  url: string;
};

export type PlateStore = {
  getSnapshot(): Plate;
  subscribe(listener: () => void): () => void;
  set(plate: Plate): void;
};

export const EMPTY_PLATE: Plate = { tone: '', message: '', url: '' };

export function createPlateStore(): PlateStore {
  let plate = EMPTY_PLATE;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => plate,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      plate = next;
      listeners.forEach((l) => l());
    },
  };
}

/** The plate on the page. */
export const pagePlate = createPlateStore();
