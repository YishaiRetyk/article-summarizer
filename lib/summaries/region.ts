// The regional refusal, for the rest of the visit (spec 11.4, 18 item 14): after one
// `region_unavailable` from either route, every ask field is hidden. The forms set it; the
// follow-up column reads it. It lives in the page's memory only.

export type RegionStore = {
  /** True once a route has refused this visit's region. */
  getSnapshot(): boolean;
  subscribe(listener: () => void): () => void;
  refuse(): void;
};

export function createRegionStore(): RegionStore {
  let refused = false;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => refused,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refuse() {
      if (refused) return;
      refused = true;
      listeners.forEach((l) => l());
    },
  };
}

/** The page's. */
export const pageRegion = createRegionStore();
