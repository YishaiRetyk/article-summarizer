import type { FollowUpStore } from '../../follow-up/store';
import { MAX_STEERED_ROWS } from '../../limits';
import {
  StoreError,
  type SaveInput,
  type StoredText,
  type SummaryRow,
  type SummaryStore,
} from '../store';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * A store that behaves like the functions of supabase/migrations/0002_limits_and_save.sql, in
 * memory, so the route's tests are a faithful stand-in for the database:
 *
 * - every charge is the statement of spec 9.3: no row when the limit is 0 or reached, else n + 1;
 * - `preflight` prunes counters older than two days, charges `ip:<hash>` for the hour (and keeps
 *   that charge on a refusal), then reads the `day` counter: `cap_reached` when the cap is 0 or
 *   the counter has reached it;
 * - `reserveAttempt` charges `day` once; `exhaustDailyCap` sets that day to the cap with greatest;
 * - `countSteeredRows` counts the URL's rows with a steer key;
 * - `saveSummary` (as migration 0003 left it), for a steered row, first returns the row of the
 *   same (url, steer_key) if there is one, then with five steered rows already there inserts
 *   nothing, not even the text, and answers `steerLimitReached`; otherwise it inserts the text
 *   first writer wins, inserts the row unless (url, steer_key) exists, and otherwise returns the
 *   existing row with `created: false`;
 * - `pruneArticleTexts` keeps the newest texts.
 *
 * And like those of 0004_follow_up_limits.sql, for the follow-up route:
 * - `preflightQuestion` prunes as `preflight` does, charges `ask:<hash>` for the hour (and keeps
 *   that charge on a refusal), then reads `day` (`cap_reached`) and `day:ask` (`share_reached`);
 * - `reserveQuestion` charges `day:ask` against the share, then `day` against the cap, and when
 *   the cap refuses takes the share's charge back, so a refused question charges neither;
 * - `loadSummaryUrl` reads a row's URL by its id.
 *
 * The Pacific day is fixed by `dayStart` (a test does not cross midnight); the clock is `now`.
 */
export function createFakeStore(options: { now: () => number; dayStart?: number }) {
  const dayStart = options.dayStart ?? Date.parse('2026-12-12T08:00:00Z');
  const counters = new Map<string, number>();
  const rows: SummaryRow[] = [];
  /** Each row's steer key, by id: a column of the table, not of the row the route returns. */
  const steerKeys = new Map<string, string>();
  const keyOf = (r: SummaryRow) => steerKeys.get(r.id);
  const texts = new Map<string, StoredText & { createdAt: number }>();
  const calls: string[] = [];
  /** A method named here throws `StoreError` with the given kind, once per entry. */
  type Method = keyof SummaryStore | keyof FollowUpStore;
  const failures: Partial<Record<Method, ('unavailable' | 'rejected')[]>> = {};
  let nextId = 1;

  const counterKey = (key: string, windowStart: number) => `${key}@${windowStart}`;
  const hourStart = () => Math.floor(options.now() / HOUR_MS) * HOUR_MS;
  const secondsTo = (instant: number) => Math.max(1, Math.ceil((instant - options.now()) / 1_000));

  /** The charging statement of spec 9.3. Returns the new n, or null when refused. */
  function charge(key: string, windowStart: number, limit: number): number | null {
    if (!(limit > 0)) return null;
    const id = counterKey(key, windowStart);
    const n = counters.get(id);
    if (n === undefined) {
      counters.set(id, 1);
      return 1;
    }
    if (n < limit) {
      counters.set(id, n + 1);
      return n + 1;
    }
    return null;
  }

  function step(name: Method) {
    calls.push(name);
    const kind = failures[name]?.shift();
    if (kind) throw new StoreError(kind);
  }

  const store: SummaryStore & FollowUpStore = {
    async lookup(url, steerKey) {
      step('lookup');
      return rows.find((r) => r.url === url && keyOf(r) === steerKey) ?? null;
    },

    async countSteeredRows(url) {
      step('countSteeredRows');
      return rows.filter((r) => r.url === url && keyOf(r) !== '').length;
    },

    async preflight(ipHash, ipLimit, cap) {
      step('preflight');
      for (const id of counters.keys()) {
        if (Number(id.split('@').pop()) < options.now() - 2 * DAY_MS) counters.delete(id);
      }
      const hour = hourStart();
      if (charge(`ip:${ipHash}`, hour, ipLimit) === null) {
        return { outcome: 'ip_limited', retryAfterSeconds: secondsTo(hour + HOUR_MS) };
      }
      const used = counters.get(counterKey('day', dayStart)) ?? 0;
      if (cap <= 0 || used >= cap) {
        return { outcome: 'cap_reached', retryAfterSeconds: secondsTo(dayStart + DAY_MS) };
      }
      return { outcome: 'ok', retryAfterSeconds: 0 };
    },

    async readArticleText(url) {
      step('readArticleText');
      const text = texts.get(url);
      return text ? { title: text.title, text: text.text, truncated: text.truncated } : null;
    },

    async reserveAttempt(cap) {
      step('reserveAttempt');
      return {
        allowed: charge('day', dayStart, cap) !== null,
        windowStart: new Date(dayStart).toISOString(),
        retryAfterSeconds: secondsTo(dayStart + DAY_MS),
      };
    },

    async exhaustDailyCap(windowStart, cap) {
      step('exhaustDailyCap');
      const id = counterKey('day', Date.parse(windowStart));
      counters.set(id, Math.max(counters.get(id) ?? 0, Math.max(cap, 0)));
    },

    async saveSummary(input: SaveInput) {
      step('saveSummary');
      if (input.steerKey !== '') {
        const same = rows.find((r) => r.url === input.url && keyOf(r) === input.steerKey);
        if (same) return { row: { ...same }, created: false };
        const steered = rows.filter((r) => r.url === input.url && keyOf(r) !== '').length;
        if (steered >= MAX_STEERED_ROWS) return { steerLimitReached: true };
      }
      if (!texts.has(input.url)) {
        texts.set(input.url, {
          title: input.title,
          text: input.text,
          truncated: input.truncated,
          createdAt: options.now(),
        });
      }
      const existing = rows.find((r) => r.url === input.url && keyOf(r) === input.steerKey);
      if (existing) return { row: { ...existing }, created: false };
      const row: SummaryRow = {
        id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
        url: input.url,
        steer: input.steer,
        title: input.title,
        language: input.language,
        takeaway: input.takeaway,
        key_points: [...input.keyPoints],
        truncated: input.truncated,
        created_at: new Date(options.now()).toISOString(),
      };
      rows.push(row);
      steerKeys.set(row.id, input.steerKey);
      return { row: { ...row }, created: true };
    },

    async preflightQuestion(ipHash, ipLimit, cap, share) {
      step('preflightQuestion');
      for (const id of counters.keys()) {
        if (Number(id.split('@').pop()) < options.now() - 2 * DAY_MS) counters.delete(id);
      }
      const hour = hourStart();
      if (charge(`ask:${ipHash}`, hour, ipLimit) === null) {
        return { outcome: 'ip_limited', retryAfterSeconds: secondsTo(hour + HOUR_MS) };
      }
      const untilTomorrow = secondsTo(dayStart + DAY_MS);
      const used = counters.get(counterKey('day', dayStart)) ?? 0;
      if (cap <= 0 || used >= cap)
        return { outcome: 'cap_reached', retryAfterSeconds: untilTomorrow };
      const asked = counters.get(counterKey('day:ask', dayStart)) ?? 0;
      if (share <= 0 || asked >= share) {
        return { outcome: 'share_reached', retryAfterSeconds: untilTomorrow };
      }
      return { outcome: 'ok', retryAfterSeconds: 0 };
    },

    async loadSummaryUrl(id) {
      step('loadSummaryUrl');
      return rows.find((r) => r.id === id)?.url ?? null;
    },

    async reserveQuestion(cap, share) {
      step('reserveQuestion');
      const reservation = {
        windowStart: new Date(dayStart).toISOString(),
        retryAfterSeconds: secondsTo(dayStart + DAY_MS),
      };
      const before = counters.get(counterKey('day:ask', dayStart));
      if (charge('day:ask', dayStart, share) === null) {
        return { outcome: 'share_reached', ...reservation };
      }
      if (charge('day', dayStart, cap) === null) {
        // The block's rollback: the share's charge goes too.
        const id = counterKey('day:ask', dayStart);
        if (before === undefined) counters.delete(id);
        else counters.set(id, before);
        return { outcome: 'cap_reached', ...reservation };
      }
      return { outcome: 'ok', ...reservation };
    },

    async pruneArticleTexts(keep) {
      step('pruneArticleTexts');
      const newest = [...texts.entries()].sort((a, b) => b[1].createdAt - a[1].createdAt);
      for (const [url] of newest.slice(keep)) texts.delete(url);
    },
  };

  return {
    store,
    rows,
    texts,
    calls,
    failures,
    /** Every counter charged, by key and window. */
    counters: counters as ReadonlyMap<string, number>,
    /** The value of a counter in its current window (`day`, `day:ask`, `ip:<hash>`, `ask:<hash>`). */
    counter(key: string) {
      const window = key === 'day' || key === 'day:ask' ? dayStart : hourStart();
      return counters.get(counterKey(key, window)) ?? 0;
    },
    dayStart,
  };
}
