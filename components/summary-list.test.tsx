// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import type { Cursor, ListenStatus, SummarySource } from '../lib/summaries/source';
import { createSummaryStore, upsertSummary } from '../lib/summaries/store';
import { SummaryList } from './summary-list';
import { page, rawRow } from './test-rows';

afterEach(cleanup);

// A fake source standing in for Supabase: each read takes the next answer from the queue.
function fakeSource(answers: (unknown[] | Error)[]) {
  const log: string[] = [];
  const reads: (Cursor | undefined)[] = [];
  let onInsert: (raw: unknown) => void = () => {};
  let onStatus: (s: ListenStatus) => void = () => {};
  const source: SummarySource = {
    async readPage(before) {
      log.push('read');
      reads.push(before);
      const next = answers.shift() ?? [];
      if (next instanceof Error) throw next;
      return next;
    },
    listen(i, s) {
      log.push('listen');
      onInsert = i;
      onStatus = s;
      return () => log.push('stop');
    },
  };
  return {
    source,
    log,
    reads,
    insert: (raw: unknown) => act(() => onInsert(raw)),
    status: (s: ListenStatus) => act(async () => onStatus(s)),
  };
}

function setup(answers: (unknown[] | Error)[]) {
  const fake = fakeSource(answers);
  const store = createSummaryStore();
  render(<SummaryList source={fake.source} store={store} />);
  return { ...fake, store };
}

const titles = () => [...document.querySelectorAll('.list > li h2')].map((h) => h.textContent);
const node = (n: number) => document.getElementById(`s-${rawRow(n).id}`);

describe('the list states (spec 11.5)', () => {
  test('it subscribes first, says "Loading summaries…", and reads only once SUBSCRIBED', async () => {
    const fake = setup([page(1, 3)]);
    expect(screen.getByText('Loading summaries…')).toBeTruthy();
    expect(fake.log).toEqual(['listen']);
    await fake.status('SUBSCRIBED');
    expect(fake.log).toEqual(['listen', 'read']);
    expect(fake.reads).toEqual([undefined]);
    expect(screen.queryByText('Loading summaries…')).toBeNull();
    expect(titles()).toEqual([
      'Row 3 (opens in new tab)',
      'Row 2 (opens in new tab)',
      'Row 1 (opens in new tab)',
    ]);
  });

  test('empty: "No summaries yet." and "Paste a link to add the first."', async () => {
    const fake = setup([[]]);
    await fake.status('SUBSCRIBED');
    expect(screen.getByText('No summaries yet.')).toBeTruthy();
    expect(screen.getByText('Paste a link to add the first.')).toBeTruthy();
    expect(screen.queryByText('Show older')).toBeNull();
  });

  test('a row arriving on an empty list replaces the empty state', async () => {
    const fake = setup([[]]);
    await fake.status('SUBSCRIBED');
    fake.insert(rawRow(1));
    expect(screen.queryByText('No summaries yet.')).toBeNull();
    expect(titles()).toEqual(['Row 1 (opens in new tab)']);
  });

  test('unavailable when the read fails, with a working "Try again"', async () => {
    const fake = setup([new Error('down'), page(1, 2)]);
    await fake.status('SUBSCRIBED');
    expect(screen.getByText('The list is unavailable right now. Try again shortly.')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Try again' });
    button.focus();
    fireEvent.click(button);
    // Waiting: aria-disabled, never disabled; it keeps the focus and ignores a second press.
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(screen.getByText('Loading summaries…')).toBeTruthy();
    fireEvent.click(button);
    expect(fake.log).toEqual(['listen', 'read', 'stop', 'listen']);
    await fake.status('SUBSCRIBED');
    expect(titles()).toEqual(['Row 2 (opens in new tab)', 'Row 1 (opens in new tab)']);
    // The focus goes to the first row that arrives.
    expect(document.activeElement).toBe(node(2)?.querySelector('.title a'));
  });

  test('unavailable when the subscription fails before the first load', async () => {
    const fake = setup([]);
    await fake.status('CHANNEL_ERROR');
    expect(screen.getByText('The list is unavailable right now. Try again shortly.')).toBeTruthy();
    expect(fake.log).toEqual(['listen']);
  });

  test('a refetch that fails after the first load leaves the list as it is', async () => {
    const fake = setup([page(1, 2), new Error('down')]);
    await fake.status('SUBSCRIBED');
    await fake.status('SUBSCRIBED');
    expect(titles()).toHaveLength(2);
    expect(screen.queryByText(/unavailable/)).toBeNull();
  });
});

describe('an insert while the first read has failed (review F2)', () => {
  test('"Try again" and the unavailable state stay; the insert is kept and merged', async () => {
    const fake = setup([new Error('down'), page(1, 150).slice(0, 100)]);
    await fake.status('SUBSCRIBED');
    fake.insert(rawRow(500));
    // Still unavailable, with "Try again"; the row that arrived is not shown on its own.
    expect(screen.getByText('The list is unavailable right now. Try again shortly.')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Try again' });
    expect(titles()).toEqual([]);
    expect(screen.queryByText('Show older')).toBeNull();
    button.focus();
    fireEvent.click(button);
    await fake.status('SUBSCRIBED');
    // The first page arrives and the row received meanwhile is merged into it, at its place.
    expect(titles()).toHaveLength(101);
    expect(titles()[0]).toBe('Row 500 (opens in new tab)');
    expect(screen.queryByText(/unavailable/)).toBeNull();
    // After the retry, paging works.
    expect(screen.getByRole('button', { name: 'Show older' })).toBeTruthy();
  });

  test('before any first page, an insert does not stand in for the list while loading', async () => {
    const fake = setup([]);
    fake.insert(rawRow(1));
    expect(screen.getByText('Loading summaries…')).toBeTruthy();
    expect(titles()).toEqual([]);
  });
});

describe("the list's state is announced (review F3, spec 11.7)", () => {
  const region = () => document.querySelector('.blank [role="status"]');

  test("one status region, always in the page, holds each state's sentence and nothing else", async () => {
    const fake = setup([new Error('down'), []]);
    const live = region();
    expect(live?.textContent).toBe('Loading summaries…');
    await fake.status('SUBSCRIBED');
    expect(region()).toBe(live);
    expect(live?.textContent).toBe('The list is unavailable right now. Try again shortly.');
    // "Try again" is outside the region, so it is not read out with the sentence.
    const button = screen.getByRole('button', { name: 'Try again' });
    expect(live?.contains(button)).toBe(false);
    fireEvent.click(button);
    expect(live?.textContent).toBe('Loading summaries…');
    await fake.status('SUBSCRIBED');
    expect(region()).toBe(live);
    expect(live?.textContent).toBe('No summaries yet.Paste a link to add the first.');
  });

  test('with rows on the page the region is empty but still there', async () => {
    const fake = setup([page(1, 2)]);
    const live = region();
    await fake.status('SUBSCRIBED');
    expect(region()).toBe(live);
    expect(live?.textContent).toBe('');
  });
});

describe('Show older (spec 9.6, 11.6)', () => {
  test('pages by the (created_at, id) cursor, hands the focus on, and ends', async () => {
    const fake = setup([page(106, 205), page(6, 105), page(1, 5)]);
    await fake.status('SUBSCRIBED');
    expect(document.querySelectorAll('.list > li')).toHaveLength(100);

    const more = screen.getByRole('button', { name: 'Show older' });
    more.focus();
    await act(async () => fireEvent.click(more));
    const last = rawRow(106);
    expect(fake.reads[1]).toEqual({ created_at: last.created_at, id: last.id });
    expect(document.querySelectorAll('.list > li')).toHaveLength(200);
    expect(document.activeElement).toBe(node(105)?.querySelector('.title a'));

    screen.getByRole('button', { name: 'Show older' }).focus();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Show older' })));
    expect(fake.reads[2]).toEqual({ created_at: rawRow(6).created_at, id: rawRow(6).id });
    expect(document.querySelectorAll('.list > li')).toHaveLength(205);
    expect(document.activeElement).toBe(node(5)?.querySelector('.title a'));
    // A short page is the end: the sentence takes the button's place.
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
    expect(screen.getByText('No older summaries.')).toBeTruthy();
  });

  test('a first page shorter than 100 rows is already the end', async () => {
    const fake = setup([page(1, 3)]);
    await fake.status('SUBSCRIBED');
    expect(screen.getByText('No older summaries.')).toBeTruthy();
  });
});

describe('Realtime and the upsert by id', () => {
  test('an insert goes to the top; a repeated id and a bad payload change nothing', async () => {
    const fake = setup([page(1, 3)]);
    await fake.status('SUBSCRIBED');
    fake.insert(rawRow(4));
    fake.insert(rawRow(4));
    fake.insert({ ...rawRow(9), key_points: ['only one'] });
    expect(titles()[0]).toBe('Row 4 (opens in new tab)');
    expect(titles()).toHaveLength(4);
  });

  test('the refetch on every SUBSCRIBED adds what is new and duplicates nothing', async () => {
    const fake = setup([page(1, 3), page(1, 5)]);
    await fake.status('SUBSCRIBED');
    await fake.status('SUBSCRIBED');
    expect(fake.reads).toEqual([undefined, undefined]);
    expect(titles()).toHaveLength(5);
  });

  test('upsertSummary (for the POST response) feeds the same list', async () => {
    const fake = setup([page(1, 2)]);
    await fake.status('SUBSCRIBED');
    act(() => {
      expect(upsertSummary(rawRow(7), fake.store)?.id).toBe(rawRow(7).id);
    });
    expect(upsertSummary({ id: 'broken' }, fake.store)).toBeNull();
    expect(titles()[0]).toBe('Row 7 (opens in new tab)');
  });

  test('criterion 4: a row that stays keeps its DOM node when another arrives', async () => {
    const fake = setup([page(1, 3)]);
    await fake.status('SUBSCRIBED');
    const before = node(2);
    const title = before?.querySelector('.title a');
    expect(before).not.toBeNull();
    fake.insert(rawRow(4));
    expect(node(4)).not.toBeNull();
    expect(node(2)).toBe(before);
    expect(node(2)?.querySelector('.title a')).toBe(title);
    expect(document.body.contains(before)).toBe(true);
    // The same holds for an older page and for the refetch.
    await fake.status('SUBSCRIBED');
    expect(node(2)).toBe(before);
  });
});
