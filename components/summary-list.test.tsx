// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import type { Cursor, ListenStatus, SummarySource } from '../lib/summaries/source';
import { createSummaryStore, upsertSummary } from '../lib/summaries/store';
import { SummaryList } from './summary-list';
import { page, rawRow } from './test-rows';

afterEach(cleanup);

type Answer = unknown[] | Error | Promise<unknown[]>;

// A read that answers when the test says so.
function deferred() {
  let resolve: (rows: unknown[]) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<unknown[]>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

// A fake source standing in for Supabase: each read takes the next answer from the queue.
function fakeSource(answers: Answer[]) {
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
      return await next;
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

function setup(answers: Answer[]) {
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

  test('unavailable when the subscription fails before the first load and so does the read', async () => {
    const fake = setup([new Error('down')]);
    await fake.status('CHANNEL_ERROR');
    expect(screen.getByText('The list is unavailable right now. Try again shortly.')).toBeTruthy();
    expect(fake.log).toEqual(['listen', 'read']);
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

describe('a subscription that fails before the first page (review round 2, F3)', () => {
  for (const status of ['CLOSED', 'CHANNEL_ERROR', 'TIMED_OUT'] as const) {
    test(`${status} with a failing read: unavailable, never an endless "Loading summaries…"`, async () => {
      const fake = setup([new Error('down')]);
      await fake.status(status);
      expect(screen.queryByText('Loading summaries…')).toBeNull();
      expect(
        screen.getByText('The list is unavailable right now. Try again shortly.'),
      ).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' }).getAttribute('aria-disabled')).toBe(
        'false',
      );
    });

    test(`${status} during a retry: "Try again" becomes pressable again`, async () => {
      const fake = setup([new Error('down'), new Error('still down'), page(1, 2)]);
      await fake.status('SUBSCRIBED');
      const button = screen.getByRole('button', { name: 'Try again' });
      button.focus();
      fireEvent.click(button);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      await fake.status(status);
      expect(button.getAttribute('aria-disabled')).toBe('false');
      expect(
        screen.getByText('The list is unavailable right now. Try again shortly.'),
      ).toBeTruthy();
      expect(document.activeElement).toBe(button);
      // And it works the next time.
      fireEvent.click(button);
      await fake.status('SUBSCRIBED');
      expect(titles()).toHaveLength(2);
    });

    test(`${status} with a working read: the list shows, since reading needs no Realtime`, async () => {
      const fake = setup([page(1, 3), page(1, 4)]);
      await fake.status(status);
      expect(titles()).toHaveLength(3);
      expect(screen.queryByText(/unavailable|Loading/)).toBeNull();
      // A later SUBSCRIBED reads the first page again.
      await fake.status('SUBSCRIBED');
      expect(titles()).toHaveLength(4);
    });
  }

  test('after the first page, a failing subscription leaves the list as it is', async () => {
    const fake = setup([page(1, 3)]);
    await fake.status('SUBSCRIBED');
    await fake.status('CHANNEL_ERROR');
    await fake.status('CLOSED');
    expect(fake.log).toEqual(['listen', 'read']);
    expect(titles()).toHaveLength(3);
  });

  test('a recovery without a press, while "Try again" has the focus, hands it to the first row', async () => {
    const fake = setup([new Error('down'), page(1, 2)]);
    await fake.status('SUBSCRIBED');
    screen.getByRole('button', { name: 'Try again' }).focus();
    // Realtime rejoins by itself.
    await fake.status('SUBSCRIBED');
    expect(document.activeElement).toBe(node(2)?.querySelector('.title a'));
  });
});

describe('"Try again" hands the focus to the list as rendered (review round 2, F4)', () => {
  test('a row that Realtime delivered during the read gets the focus', async () => {
    const answer = deferred();
    const fake = setup([new Error('down'), answer.promise]);
    await fake.status('SUBSCRIBED');
    const button = screen.getByRole('button', { name: 'Try again' });
    button.focus();
    fireEvent.click(button);
    await fake.status('SUBSCRIBED'); // the read is out, with an empty snapshot to come
    fake.insert(rawRow(9));
    await act(async () => answer.resolve([]));
    expect(titles()).toEqual(['Row 9 (opens in new tab)']);
    expect(document.activeElement).toBe(node(9)?.querySelector('.title a'));
  });

  test('with nothing to show, the focus goes to the sentence, not to the page', async () => {
    const fake = setup([new Error('down'), []]);
    await fake.status('SUBSCRIBED');
    const button = screen.getByRole('button', { name: 'Try again' });
    button.focus();
    fireEvent.click(button);
    await fake.status('SUBSCRIBED');
    expect(document.activeElement).toBe(document.querySelector('.blank [role="status"]'));
    expect(document.activeElement?.textContent).toBe(
      'No summaries yet.Paste a link to add the first.',
    );
  });
});

describe('the end of the list after a refetch (review round 2, F2)', () => {
  test('an empty list, an outage, 101 rows saved, reconnect: "Show older" is offered', async () => {
    const fake = setup([[], page(2, 101), [rawRow(1)]]);
    await fake.status('SUBSCRIBED');
    expect(screen.getByText('No summaries yet.')).toBeTruthy();
    await fake.status('CHANNEL_ERROR'); // the outage
    await fake.status('SUBSCRIBED'); // the reconnect reads the newest 100 of 101
    expect(titles()).toHaveLength(100);
    expect(screen.queryByText('No older summaries.')).toBeNull();
    const more = screen.getByRole('button', { name: 'Show older' });
    await act(async () => fireEvent.click(more));
    expect(titles()).toHaveLength(101);
    expect(screen.getByText('No older summaries.')).toBeTruthy();
  });

  test('a refetch shorter than a page ends the list again', async () => {
    const fake = setup([page(1, 100), page(1, 100), page(1, 50)]);
    await fake.status('SUBSCRIBED');
    expect(screen.getByRole('button', { name: 'Show older' })).toBeTruthy();
    // The table shrank to 50 rows (rows removed by hand): all of them are in the first page.
    fake.reads.length = 0;
    await fake.status('SUBSCRIBED');
    await fake.status('SUBSCRIBED');
    expect(screen.getByText('No older summaries.')).toBeTruthy();
  });

  test('a refetch while "Show older" is waiting leaves the paging to decide', async () => {
    const older = deferred();
    const fake = setup([page(101, 200), older.promise, page(101, 200)]);
    await fake.status('SUBSCRIBED');
    const more = screen.getByRole('button', { name: 'Show older' });
    fireEvent.click(more);
    await fake.status('SUBSCRIBED');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    await act(async () => older.resolve(page(1, 3)));
    expect(screen.getByText('No older summaries.')).toBeTruthy();
    expect(titles()).toHaveLength(103);
  });
});

describe('a reconnect against the rows held (review round 3, F1 and F2)', () => {
  const showOlder = () => screen.queryByRole('button', { name: 'Show older' });

  test('F1: 101 rows, the end confirmed by paging, a reconnect with no change keeps the end', async () => {
    const fake = setup([page(2, 101), [rawRow(1)], page(2, 101)]);
    await fake.status('SUBSCRIBED');
    await act(async () => fireEvent.click(showOlder()!));
    expect(titles()).toHaveLength(101);
    expect(screen.getByText('No older summaries.')).toBeTruthy();
    await fake.status('CHANNEL_ERROR');
    await fake.status('SUBSCRIBED'); // the page reaches down to a row held: merged
    expect(screen.getByText('No older summaries.')).toBeTruthy();
    expect(showOlder()).toBeNull();
    expect(fake.reads).toHaveLength(3);
  });

  test('F2: rows 1 to 100 held, 101 to 201 saved during a cut: no row is left unreachable', async () => {
    const fake = setup([page(1, 100), page(102, 201), page(2, 101), [rawRow(1)]]);
    await fake.status('SUBSCRIBED');
    await fake.status('CLOSED');
    await fake.status('SUBSCRIBED'); // rows 102 to 201: a full page that reaches no row held
    expect(titles()).toHaveLength(100);
    expect(titles()[0]).toBe('Row 201 (opens in new tab)');
    expect(titles().at(-1)).toBe('Row 102 (opens in new tab)');
    await act(async () => fireEvent.click(showOlder()!));
    expect(fake.reads[2]).toEqual({ created_at: rawRow(102).created_at, id: rawRow(102).id });
    expect(titles()).toContain('Row 101 (opens in new tab)');
    await act(async () => fireEvent.click(showOlder()!));
    expect(titles()).toHaveLength(201);
    expect(screen.getByText('No older summaries.')).toBeTruthy();
  });

  test('a reconnect with a few new rows merges them and leaves "Show older" as it was', async () => {
    const fake = setup([page(1, 100), page(41, 140)]);
    await fake.status('SUBSCRIBED');
    await fake.status('SUBSCRIBED');
    expect(titles()).toHaveLength(140);
    expect(showOlder()).toBeTruthy();
  });

  test('a gap while "Show older" is waiting: its answer is dropped, and paging starts again below the page', async () => {
    const older = deferred();
    const fake = setup([page(101, 200), older.promise, page(302, 401)]);
    await fake.status('SUBSCRIBED');
    fireEvent.click(showOlder()!);
    await fake.status('SUBSCRIBED'); // rows 302 to 401: a gap
    await act(async () => older.resolve(page(1, 100))); // the answer below the old cursor
    expect(titles()).toHaveLength(100);
    expect(titles().at(-1)).toBe('Row 302 (opens in new tab)');
    expect(showOlder()?.getAttribute('aria-disabled')).toBe('false');
    fake.reads.length = 0;
    await act(async () => fireEvent.click(showOlder()!));
    expect(fake.reads[0]).toEqual({ created_at: rawRow(302).created_at, id: rawRow(302).id });
  });

  test('a Realtime insert that lands between the read and the merge keeps its place', async () => {
    const answer = deferred();
    const fake = setup([page(1, 100), answer.promise]);
    await fake.status('SUBSCRIBED');
    await fake.status('SUBSCRIBED');
    fake.insert(rawRow(500));
    await act(async () => answer.resolve(page(102, 201))); // a gap
    expect(titles()).toHaveLength(101);
    expect(titles()[0]).toBe('Row 500 (opens in new tab)');
    expect(titles().at(-1)).toBe('Row 102 (opens in new tab)');
  });

  test('rows held only from Realtime, older than a full page after a cut: a gap, then paging finds them', async () => {
    const fake = setup([[], page(2, 101), [rawRow(1)]]);
    await fake.status('SUBSCRIBED');
    fake.insert(rawRow(1));
    expect(screen.getByText('No older summaries.')).toBeTruthy();
    await fake.status('CHANNEL_ERROR');
    await fake.status('SUBSCRIBED');
    expect(titles()).toHaveLength(100);
    await act(async () => fireEvent.click(showOlder()!));
    expect(titles()).toHaveLength(101);
    expect(titles().at(-1)).toBe('Row 1 (opens in new tab)');
    expect(screen.getByText('No older summaries.')).toBeTruthy();
  });
});

describe('the focus after a press, by pointer or keyboard (review round 3, F3)', () => {
  // A pointer press leaves the focus on the body in some browsers (Safari); jsdom's click does
  // the same. The focus is handed on when it is still on the button or on nothing.
  const elsewhere = () => document.querySelector<HTMLElement>('.list > li .copy-btn')!;

  for (const where of ['the button', 'the body', 'elsewhere'] as const) {
    test(`"Show older" with the focus on ${where} when the page arrives`, async () => {
      const answer = deferred();
      const fake = setup([page(101, 200), answer.promise]);
      await fake.status('SUBSCRIBED');
      const more = screen.getByRole('button', { name: 'Show older' });
      if (where === 'the button') more.focus();
      fireEvent.click(more);
      if (where === 'the body') (document.activeElement as HTMLElement | null)?.blur();
      if (where === 'elsewhere') elsewhere().focus();
      const before = document.activeElement;
      await act(async () => answer.resolve(page(1, 100)));
      if (where === 'elsewhere') expect(document.activeElement).toBe(before);
      else expect(document.activeElement).toBe(node(100)?.querySelector('.title a'));
    });

    test(`"Try again" with the focus on ${where} when the list arrives`, async () => {
      const answer = deferred();
      const fake = setup([new Error('down'), answer.promise]);
      await fake.status('SUBSCRIBED');
      const button = screen.getByRole('button', { name: 'Try again' });
      if (where === 'the button') button.focus();
      fireEvent.click(button);
      await fake.status('SUBSCRIBED');
      if (where === 'the body') (document.activeElement as HTMLElement | null)?.blur();
      // Moved elsewhere: to the page's heading, made focusable for the test.
      const heading = document.createElement('h1');
      heading.tabIndex = -1;
      document.body.prepend(heading);
      if (where === 'elsewhere') heading.focus();
      await act(async () => answer.resolve(page(1, 3)));
      if (where === 'elsewhere') expect(document.activeElement).toBe(heading);
      else expect(document.activeElement).toBe(node(3)?.querySelector('.title a'));
      heading.remove();
    });
  }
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
