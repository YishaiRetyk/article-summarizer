import { createSocket } from 'node:dgram';
import dns from 'node:dns';

/**
 * Stubbed DNS for the tests of `safeFetch`: a nameserver on loopback that answers A and AAAA
 * queries from a table.
 *
 * `guarded-fetch` takes no resolver of ours. It resolves with c-ares and reads the nameservers
 * from `dns.getServers()`, as its README says. So the tests point the process at this stub with
 * `dns.setServers()`, and every line of the library's resolving and validating runs as it does
 * in production, on the records the table returns.
 */

/** The records of one name. A name with several sets answers its first lookup with the first
 * set, its second with the second, and so on, the last set repeating: a name that rebinds. */
export type Records = { a?: string[]; aaaa?: string[] };

export type StubNameserver = {
  /** Sets the records of a name; any earlier ones are replaced. */
  set(name: string, ...records: Records[]): void;
  /** Every query received, oldest first, as `A name` or `AAAA name`. */
  queries: string[];
  /** Forgets every name and every query. */
  reset(): void;
  stop(): Promise<void>;
};

const TYPE_A = 1;
const TYPE_AAAA = 28;
const NAME_ERROR = 3;

export async function startStubNameserver(): Promise<StubNameserver> {
  const zone = new Map<string, Records[]>();
  const asked = new Map<string, number>();
  const queries: string[] = [];
  const socket = createSocket('udp4');

  socket.on('message', (query, from) => {
    const { name, type, questionEnd } = readQuestion(query);
    const label = type === TYPE_A ? 'A' : type === TYPE_AAAA ? 'AAAA' : `TYPE${type}`;
    const key = `${label} ${name}`;
    queries.push(key);

    const sets = zone.get(name);
    const nth = asked.get(key) ?? 0;
    asked.set(key, nth + 1);
    const records = sets?.[Math.min(nth, sets.length - 1)];
    const addresses =
      type === TYPE_A ? (records?.a ?? []) : type === TYPE_AAAA ? (records?.aaaa ?? []) : [];
    const data = addresses.map((address) =>
      type === TYPE_A ? ipv4Bytes(address) : ipv6Bytes(address),
    );

    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2); // the query's id
    // A response, recursion available, and "no such name" for a name not in the table.
    header.writeUInt16BE(0x8180 | (sets ? 0 : NAME_ERROR), 2);
    header.writeUInt16BE(1, 4); // one question, echoed
    header.writeUInt16BE(data.length, 6);
    const answers = data.map((bytes) => {
      const record = Buffer.alloc(12);
      record.writeUInt16BE(0xc00c, 0); // the name: a pointer to the question
      record.writeUInt16BE(type, 2);
      record.writeUInt16BE(1, 4); // class IN
      record.writeUInt32BE(0, 6); // TTL 0
      record.writeUInt16BE(bytes.length, 10);
      return Buffer.concat([record, bytes]);
    });
    socket.send(
      Buffer.concat([header, query.subarray(12, questionEnd), ...answers]),
      from.port,
      from.address,
    );
  });

  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
  const serversBefore = dns.getServers();
  dns.setServers([`127.0.0.1:${socket.address().port}`]);

  return {
    set(name, ...records) {
      zone.set(name.toLowerCase(), records);
    },
    queries,
    reset() {
      zone.clear();
      asked.clear();
      queries.length = 0;
    },
    async stop() {
      dns.setServers(serversBefore);
      await new Promise<void>((resolve) => socket.close(() => resolve()));
    },
  };
}

function readQuestion(query: Buffer): { name: string; type: number; questionEnd: number } {
  const labels: string[] = [];
  let offset = 12;
  while (query[offset] !== 0) {
    const length = query[offset];
    labels.push(query.subarray(offset + 1, offset + 1 + length).toString('latin1'));
    offset += 1 + length;
  }
  const type = query.readUInt16BE(offset + 1);
  return { name: labels.join('.').toLowerCase(), type, questionEnd: offset + 5 };
}

function ipv4Bytes(address: string): Buffer {
  return Buffer.from(address.split('.').map(Number));
}

function ipv6Bytes(address: string): Buffer {
  // The URL parser writes any spelling in the one canonical form, in hex throughout.
  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const [head, tail] = canonical.split('::');
  const before = head === '' ? [] : head.split(':');
  const after = tail === undefined || tail === '' ? [] : tail.split(':');
  const zeros = tail === undefined ? 0 : 8 - before.length - after.length;
  const groups = [...before, ...Array<string>(zeros).fill('0'), ...after];
  const bytes = Buffer.alloc(16);
  groups.forEach((group, index) => bytes.writeUInt16BE(Number.parseInt(group, 16), index * 2));
  return bytes;
}
