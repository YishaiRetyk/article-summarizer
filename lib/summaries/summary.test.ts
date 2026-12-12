import { describe, expect, test } from 'vitest';
import observed from './fixtures/realtime-insert.json';
import {
  copyText,
  dirOf,
  hostOf,
  parseSummary,
  timeKey,
  mergeFirstPage,
  upsertById,
  type Summary,
} from './summary';

const good = {
  id: '0e1f6586-d015-4359-a084-3f91394022c1',
  url: 'https://go.dev/blog/slices-intro',
  steer: '',
  title: 'Go Slices: usage and internals',
  language: 'en',
  takeaway: 'Go slices are descriptors over arrays.',
  key_points: ['One.', 'Two.', 'Three.'],
  truncated: false,
  created_at: '2026-12-10T15:43:00.123456+00:00',
};

function row(id: string, created_at: string): Summary {
  const parsed = parseSummary({ ...good, id, created_at });
  if (!parsed) throw new Error('test row did not parse');
  return parsed;
}

describe('the row parser', () => {
  test('accepts a good row and keeps only the listed columns', () => {
    expect(parseSummary({ ...good, steer_key: 'secret-looking' })).toEqual(good);
  });

  test('rejects key_points of the wrong length', () => {
    expect(parseSummary({ ...good, key_points: ['One.', 'Two.'] })).toBeNull();
    expect(parseSummary({ ...good, key_points: ['1', '2', '3', '4'] })).toBeNull();
  });

  test('rejects a missing field', () => {
    for (const field of Object.keys(good)) {
      const partial: Record<string, unknown> = { ...good };
      delete partial[field];
      expect(parseSummary(partial), field).toBeNull();
    }
  });

  test('rejects a non-string where a string belongs', () => {
    expect(parseSummary({ ...good, title: 42 })).toBeNull();
    expect(parseSummary({ ...good, key_points: ['One.', 2, 'Three.'] })).toBeNull();
    expect(parseSummary({ ...good, truncated: 'false' })).toBeNull();
    expect(parseSummary(null)).toBeNull();
    expect(parseSummary('row')).toBeNull();
  });

  test('rejects a key_points array literal string: Realtime sends a JSON array', () => {
    expect(parseSummary({ ...good, key_points: '{One.,Two.,Three.}' })).toBeNull();
  });

  test('rejects a link that is not http or https, a bad language and a bad time', () => {
    expect(parseSummary({ ...good, url: 'javascript:alert(1)' })).toBeNull();
    expect(parseSummary({ ...good, language: 'eng' })).toBeNull();
    expect(parseSummary({ ...good, created_at: 'yesterday' })).toBeNull();
  });

  test('accepts the INSERT payload Realtime really sent on the preview project', () => {
    const parsed = parseSummary(observed.payload.new);
    expect(parsed).not.toBeNull();
    expect(parsed?.key_points).toEqual(observed.wire.data.record.key_points);
    expect(parsed?.created_at).toBe('2026-12-12T17:02:36.777384+00:00');
    expect(parsed).not.toHaveProperty('steer_key');
  });

  test('the observed wire frame: text[] as a JSON array, created_at with microseconds', () => {
    const types = Object.fromEntries(observed.wire.data.columns.map((c) => [c.name, c.type]));
    expect(types.key_points).toBe('_text');
    expect(types.created_at).toBe('timestamptz');
    expect(Array.isArray(observed.wire.data.record.key_points)).toBe(true);
    expect(observed.wire.data.record.created_at).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}\+00:00$/,
    );
  });
});

describe('timeKey', () => {
  test('keeps microseconds, which a Date would drop', () => {
    expect(timeKey('2026-12-12T17:02:36.777384+00:00')).toBeGreaterThan(
      timeKey('2026-12-12T17:02:36.777383+00:00')!,
    );
  });

  test('reads Z, an offset and no fraction alike', () => {
    expect(timeKey('2026-12-12T17:02:36Z')).toBe(timeKey('2026-12-12T19:02:36.000+02:00'));
    expect(timeKey('2026-12-12 17:02:36.5+00')).toBe(timeKey('2026-12-12T17:02:36.500000Z'));
  });
});

describe('upsert by id', () => {
  const a = row('aaaaaaaa-0000-4000-8000-000000000000', '2026-12-10T10:00:00+00:00');
  const b = row('bbbbbbbb-0000-4000-8000-000000000000', '2026-12-10T11:00:00+00:00');
  const c = row('cccccccc-0000-4000-8000-000000000000', '2026-12-10T12:00:00+00:00');

  test('the first load is ordered newest first', () => {
    expect(upsertById([], [a, c, b]).map((r) => r.id)).toEqual([c.id, b.id, a.id]);
  });

  test('a new id goes to the top', () => {
    const next = row('dddddddd-0000-4000-8000-000000000000', '2026-12-10T13:00:00+00:00');
    expect(upsertById([c, b, a], [next])[0]).toBe(next);
  });

  test('a repeated id does not duplicate, and the row already held is kept', () => {
    const again = { ...b };
    const list = upsertById([c, b, a], [again, c]);
    expect(list.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    expect(list[1]).toBe(b);
  });

  test('an older page appends', () => {
    const older = [
      row('00000001-0000-4000-8000-000000000000', '2026-12-09T10:00:00+00:00'),
      row('00000002-0000-4000-8000-000000000000', '2026-12-08T10:00:00+00:00'),
    ];
    expect(upsertById([c, b], older).map((r) => r.id)).toEqual([
      c.id,
      b.id,
      ...older.map((r) => r.id),
    ]);
  });

  test('equal times are ordered by id, descending', () => {
    const t = '2026-12-10T10:00:00.000001+00:00';
    const low = row('11111111-0000-4000-8000-000000000000', t);
    const high = row('22222222-0000-4000-8000-000000000000', t);
    expect(upsertById([], [low, high]).map((r) => r.id)).toEqual([high.id, low.id]);
  });

  test('nothing new returns the same array', () => {
    const list = [c, b];
    expect(upsertById(list, [b])).toBe(list);
  });
});

describe('a row', () => {
  test('dir is rtl for he, ar, fa, ur and yi only', () => {
    for (const lang of ['he', 'ar', 'fa', 'ur', 'yi']) expect(dirOf(lang)).toBe('rtl');
    for (const lang of ['en', 'de', 'ru', 'ja']) expect(dirOf(lang)).toBe('ltr');
  });

  test('the host comes from the URL, without www.', () => {
    expect(hostOf('https://www.npr.org/2026/12/10/x')).toBe('npr.org');
    expect(hostOf('https://go.dev/blog/slices-intro')).toBe('go.dev');
  });

  test('Copy: title, takeaway, key points numbered 1 to 3, link, blank lines between', () => {
    expect(copyText(row(good.id, good.created_at))).toBe(
      [
        'Go Slices: usage and internals',
        '',
        'Go slices are descriptors over arrays.',
        '',
        '1. One.',
        '2. Two.',
        '3. Three.',
        '',
        'https://go.dev/blog/slices-intro',
      ].join('\n'),
    );
  });
});

describe('a first-page read against the rows held (review round 3, F1 and F2)', () => {
  // The rows held are an unbroken run of the table from its newest row down.
  const at = (n: number) =>
    row(
      `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`,
      new Date(Date.UTC(2026, 11, 1) + n * 60_000).toISOString().replace('Z', '+00:00'),
    );
  const run = (from: number, to: number) => {
    const rows: Summary[] = [];
    for (let n = to; n >= from; n -= 1) rows.push(at(n));
    return rows;
  };
  const ns = (rows: Summary[]) => rows.map((s) => Number(s.id.slice(0, 8)));

  test('a page that shares a row with the rows held is merged, with no gap', () => {
    const held = run(1, 101); // the first load and one "Show older"
    const { rows, gap } = mergeFirstPage(held, run(2, 101), true);
    expect(gap).toBe(false);
    expect(rows).toBe(held); // nothing new: the same array, every row kept as it was
  });

  test('a full page that shares no row with the rows held replaces them, keeping newer rows', () => {
    const held = run(1, 100);
    const page = run(102, 201); // 101 rows saved during a cut; row 101 lies in the gap
    const { rows, gap } = mergeFirstPage(held, page, true);
    expect(gap).toBe(true);
    expect(ns(rows)).toEqual(ns(page));
    expect(rows.at(-1)?.id).toBe(at(102).id); // "Show older" pages on from the page's last row
  });

  test('in a gap, a row that arrived over Realtime after the read keeps its place', () => {
    const held = [at(300), ...run(1, 100)]; // row 300 arrived between the read and the merge
    const { rows, gap } = mergeFirstPage(held, run(102, 201), true);
    expect(gap).toBe(true);
    expect(ns(rows)).toEqual([300, ...ns(run(102, 201))]);
    expect(rows[0]).toBe(held[0]);
  });

  test('a page shorter than a full page is the whole table: merged, no gap', () => {
    const held = run(1, 3);
    const { rows, gap } = mergeFirstPage(held, run(1, 5), false);
    expect(gap).toBe(false);
    expect(ns(rows)).toEqual([5, 4, 3, 2, 1]);
    expect(rows[2]).toBe(held[0]); // a row that stays is the same object
  });

  test('nothing held and a full page: a gap, so older rows may exist', () => {
    expect(mergeFirstPage([], run(2, 101), true).gap).toBe(true);
  });

  test('rows held only from Realtime, older than a full page that does not hold them: a gap', () => {
    const { rows, gap } = mergeFirstPage([at(1)], run(2, 101), true);
    expect(gap).toBe(true);
    expect(ns(rows)).toEqual(ns(run(2, 101)));
  });

  test('sharing a row is not enough: the page must reach down to a row held', () => {
    // Row 150 came over Realtime, so the page shares it, but row 101 is still missing: a gap.
    const held = [at(150), ...run(1, 100)];
    const { rows, gap } = mergeFirstPage(held, run(102, 201), true);
    expect(gap).toBe(true);
    expect(ns(rows)).toEqual(ns(run(102, 201)));
    expect(rows.find((s) => s.id === at(150).id)).toBe(held[0]); // still the same object
  });

  test('a full page whose last row is held joins the rows held: merged, no gap', () => {
    const held = run(1, 100);
    const { rows, gap } = mergeFirstPage(held, run(41, 140), true); // 40 rows saved meanwhile
    expect(gap).toBe(false);
    expect(ns(rows)).toEqual(ns(run(1, 140)));
  });
});
