import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';
import { afterAll, beforeAll, beforeEach, vi } from 'vitest';

/**
 * Stubbed DNS. `guarded-fetch` takes no resolver: it asks Node's own `dns.promises.Resolver`
 * for A and AAAA records, by `resolve4` and `resolve6`. A test file replaces those two methods
 * with a table, so nothing leaves the process and the rest of the library's resolving and
 * validating runs as in production, on the records of the table.
 */
export type StubDns = {
  /**
   * The addresses of a name, IPv4 and IPv6 together. Given several lists, the name answers its
   * first lookup from the first, its second from the second, and so on: a name that rebinds.
   */
  set(name: string, ...addresses: string[][]): void;
  /** Every query made, as `A name` or `AAAA name`. */
  queries: string[];
};

/** Stubs DNS for a test file, with an empty table before each test. */
export function stubDns(): StubDns {
  const zone = new Map<string, string[][]>();
  const queries: string[] = [];
  const answer = (type: 'A' | 'AAAA') => async (name: string) => {
    const nth = queries.filter((query) => query === `${type} ${name}`).length;
    queries.push(`${type} ${name}`);
    const lists = zone.get(name);
    const list = lists?.[Math.min(nth, lists.length - 1)] ?? [];
    const records = list.filter((address) => isIP(address) === (type === 'A' ? 4 : 6));
    if (records.length > 0) return records;
    // What Node reports for a name that does not exist, or has no record of this type.
    const code = lists ? 'ENODATA' : 'ENOTFOUND';
    throw Object.assign(new Error(`query${type} ${code} ${name}`), { code });
  };

  beforeAll(() => {
    vi.spyOn(dns.Resolver.prototype, 'resolve4').mockImplementation(answer('A'));
    vi.spyOn(dns.Resolver.prototype, 'resolve6').mockImplementation(answer('AAAA'));
  });
  afterAll(() => vi.restoreAllMocks());
  beforeEach(() => {
    zone.clear();
    queries.length = 0;
  });
  return { set: (name, ...addresses) => void zone.set(name, addresses), queries };
}
