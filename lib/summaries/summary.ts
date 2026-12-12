// One summary as the page holds it (spec 9.1, 9.6, 11.3), and the two things every row passes
// through: the row parser and the upsert by id. The first load, Realtime inserts, paging and the
// refetch on every SUBSCRIBED all use these two, and so does the POST response (issue #5).

/** The columns the page reads. `steer_key` is never read, and never kept if a payload has it. */
export const SUMMARY_COLUMNS =
  'id, url, steer, title, language, takeaway, key_points, truncated, created_at';

export type Summary = {
  id: string;
  url: string;
  steer: string;
  title: string;
  language: string;
  takeaway: string;
  key_points: [string, string, string];
  truncated: boolean;
  created_at: string;
};

const TIME =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/;

/**
 * A summary's `created_at` as a number of microseconds since 1970, so that two rows saved in the
 * same millisecond still sort as Postgres sorts them. Both the Data API and Realtime send
 * `2026-12-12T17:02:36.777384+00:00` (observed on the preview project). Null if unreadable.
 */
export function timeKey(value: string): number | null {
  const m = TIME.exec(value);
  if (!m) return null;
  const [, day, clock, fraction = '', zone] = m;
  const offset =
    zone === 'Z'
      ? 'Z'
      : zone.length === 3
        ? `${zone}:00`
        : zone.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const ms = Date.parse(`${day}T${clock}${offset}`);
  if (Number.isNaN(ms)) return null;
  return ms * 1000 + Number(fraction.padEnd(6, '0'));
}

const isText = (value: unknown): value is string => typeof value === 'string';

/** The row parser. Anything that is not a whole, well-formed summary is null and is not shown. */
export function parseSummary(raw: unknown): Summary | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const { id, url, steer, title, language, takeaway, key_points, truncated, created_at } = r;
  if (![id, url, steer, title, language, takeaway, created_at].every(isText)) return null;
  if (typeof truncated !== 'boolean') return null;
  if (!Array.isArray(key_points) || key_points.length !== 3 || !key_points.every(isText)) {
    return null;
  }
  const s = { id, url, steer, title, language, takeaway, created_at } as Record<string, string>;
  if (!s.id || !s.title || !s.takeaway || !/^[a-z]{2}$/.test(s.language)) return null;
  if (!/^https?:\/\//.test(s.url) || !URL.canParse(s.url)) return null;
  if (timeKey(s.created_at) === null) return null;
  return {
    id: s.id,
    url: s.url,
    steer: s.steer,
    title: s.title,
    language: s.language,
    takeaway: s.takeaway,
    key_points: [key_points[0], key_points[1], key_points[2]],
    truncated,
    created_at: s.created_at,
  };
}

/** Newest first: `order by created_at desc, id desc`, as the list read asks the database. */
export function compareSummaries(a: Summary, b: Summary): number {
  const t = timeKey(b.created_at)! - timeKey(a.created_at)!;
  if (t !== 0) return t;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * The upsert by id. A summary is never changed, so a row already held is kept as it is (the same
 * object, so its rendered row is left alone) and a new one takes its place in the order. Returns
 * the same array when nothing is new.
 */
export function upsertById(list: readonly Summary[], incoming: readonly Summary[]): Summary[] {
  const held = new Set(list.map((s) => s.id));
  const added: Summary[] = [];
  for (const s of incoming) {
    if (held.has(s.id)) continue;
    held.add(s.id);
    added.push(s);
  }
  if (added.length === 0) return list as Summary[];
  return [...list, ...added].sort(compareSummaries);
}

/**
 * A first-page read against the rows held (review round 3). The rows held are always an unbroken
 * run of the table from its newest row down. The page is the newest rows of the table, unbroken
 * too, so the two join without a gap exactly when the page reaches down to a row held, that is,
 * when its last row is held, or when the page is shorter than a full page and so is the whole
 * table. Sharing some other row is not enough: a row held only because Realtime delivered it
 * says nothing about the rows below it.
 * - The page joins: it is merged by id, and the end of the list stays as it was.
 * - Otherwise (a full page whose last row is not held) there is a gap: the page replaces the
 *   rows held, except rows newer than every row of the page, which arrived over Realtime after
 *   the read and stay; "Show older" then pages on from the page's last row.
 * A row that stays is kept as the same object in both cases.
 */
export function mergeFirstPage(
  list: readonly Summary[],
  page: readonly Summary[],
  full: boolean,
): { rows: Summary[]; gap: boolean } {
  const last = page.at(-1);
  const held = new Map(list.map((s) => [s.id, s]));
  if (!full || !last || held.has(last.id)) return { rows: upsertById(list, page), gap: false };
  const inPage = new Set(page.map((s) => s.id));
  const newer = list.filter((s) => !inPage.has(s.id) && compareSummaries(s, page[0]) < 0);
  const rows = [...newer, ...page.map((s) => held.get(s.id) ?? s)].sort(compareSummaries);
  return { rows, gap: true };
}

const RTL = new Set(['he', 'ar', 'fa', 'ur', 'yi']);

/** A row's direction comes from its language, never from dir="auto". */
export const dirOf = (language: string): 'rtl' | 'ltr' => (RTL.has(language) ? 'rtl' : 'ltr');

/** The host shown in the source bar, derived from the URL (it is not stored). */
export const hostOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

/** What Copy puts on the clipboard: plain text, blank lines between the parts. */
export const copyText = (s: Summary): string =>
  [s.title, '', s.takeaway, '', ...s.key_points.map((k, i) => `${i + 1}. ${k}`), '', s.url].join(
    '\n',
  );

const WHEN = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** The time in the source bar, in the visitor's own time zone: "10 Dec, 17:43". */
export const whenOf = (s: Summary): string =>
  WHEN.format(Math.floor(timeKey(s.created_at)! / 1000));
