// Part of the rehearsal of the gate (spec 13.4, issue #2): a small module with its tests, added
// so that a round of review has code to judge. Nothing in the app imports it, and a later commit
// of the rehearsal removes it.

// True when a request's Origin header names the given host over https. A POST route would use
// it to refuse a request that another site makes from a visitor's browser.
export function isSameOrigin(origin: string | null, host: string): boolean {
  if (origin === null || !origin.startsWith('https://')) return false;
  return origin.includes(host);
}
