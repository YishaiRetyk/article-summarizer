// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMarkStore } from '../lib/summaries/marks';
import { createPlateStore } from '../lib/summaries/plate';
import type { ListenStatus, SummarySource } from '../lib/summaries/source';
import { createSummaryStore } from '../lib/summaries/store';
import type { SubmitOutcome } from '../lib/summarize/submit';
import { StatusPlate } from './status-plate';
import { SummarizeForm } from './summarize-form';
import { SummaryList } from './summary-list';
import { page, rawRow } from './test-rows';

const WAITING = 'Fetching and summarizing the article. This usually takes under 20 seconds.';
const SLOW = 'Still working. Slow sites can take up to a minute. You can keep reading the list.';
const GAVE_UP =
  'No reply after a minute. If the summary was made, it will appear in the list. Otherwise try again.';
const NOTICE =
  "Links, steers and summaries become public, and the article's text is stored. The text, your steer and your questions go to Google's Gemini free tier, which may use them to improve its products.";

/** A submit the test answers by hand; the page's own abort answers it as the real one does. */
function fakeSubmit() {
  const calls: { url: string; signal: AbortSignal }[] = [];
  let answer: (outcome: SubmitOutcome) => void = () => {};
  const submit = vi.fn(
    (url: string, signal: AbortSignal) =>
      new Promise<SubmitOutcome>((resolve) => {
        calls.push({ url, signal });
        answer = resolve;
        signal.addEventListener('abort', () => resolve({ kind: 'aborted' }));
      }),
  );
  return { submit, calls, answer: (o: SubmitOutcome) => act(async () => answer(o)) };
}

/** The form, the plate and the list, as on the page, with a source that has `rows` loaded. */
async function setup(initial: unknown[] = page(1, 3)) {
  let rows = initial;
  const store = createSummaryStore();
  const marks = createMarkStore();
  const plate = createPlateStore();
  const fake = fakeSubmit();
  let status: (s: ListenStatus) => void = () => {};
  const older: unknown[][] = [];
  const source: SummarySource = {
    readPage: async (before) => (before ? (older.shift() ?? []) : rows),
    listen: (_insert, onStatus) => {
      status = onStatus;
      return () => {};
    },
  };
  render(
    <>
      <SummarizeForm store={store} marks={marks} plate={plate} submit={fake.submit} />
      <StatusPlate plate={plate} />
      <SummaryList source={source} store={store} marks={marks} />
    </>,
  );
  await act(async () => status('SUBSCRIBED'));
  return {
    ...fake,
    store,
    marks,
    plate,
    older,
    /** The source's next first page, and a rejoin that reads it, as after a cut connection. */
    rejoin: (next: unknown[]) => {
      rows = next;
      return act(async () => status('SUBSCRIBED'));
    },
  };
}

const field = () => screen.getByLabelText('Paste an article link') as HTMLInputElement;
const go = () => document.querySelector<HTMLButtonElement>('button.go')!;
const example = () => screen.getByRole('button', { name: 'Try an example' });
const plateText = () => document.getElementById('status')!.textContent;
const plateLink = () => document.querySelector('.status-url')!.textContent;
const tone = () => document.querySelector<HTMLElement>('.status')!.dataset.tone;
const fieldError = () => document.getElementById('url-err')!.textContent;
const titles = () =>
  [...document.querySelectorAll('.list > li h2 span:first-child')].map((t) => t.textContent);
const rowOf = (n: number) => document.getElementById(`s-${rawRow(n).id}`)!;
const tagsOf = (n: number) => [...rowOf(n).querySelectorAll('.tag')].map((t) => t.textContent);

async function type(value: string) {
  fireEvent.change(field(), { target: { value } });
}
async function press() {
  go().focus();
  await act(async () => fireEvent.submit(go().form!));
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('The form (spec 11.2)', () => {
  test('the link field, "Try an example" on its label line, Summarize, and the notice word for word', async () => {
    await setup();
    const input = field();
    expect(input.getAttribute('inputmode')).toBe('url');
    expect(input.getAttribute('enterkeyhint')).toBe('go');
    expect(input.getAttribute('autocapitalize')).toBe('off');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.required).toBe(false);
    expect(input.form!.noValidate).toBe(true);
    expect(example().closest('.lbl')!.querySelector('label')!.textContent).toBe(
      'Paste an article link',
    );
    expect(go().textContent).toBe('Summarize');
    expect(document.getElementById('notice')!.textContent).toBe(NOTICE);
    expect(input.getAttribute('aria-describedby')).toBe('url-err notice status');
    // No steer field yet (issue #6).
    expect(document.querySelectorAll('input')).toHaveLength(1);
  });

  test('"Try an example" fills the field, submits nothing, and hands the focus to Summarize', async () => {
    const h = await setup();
    fireEvent.click(example());
    expect(field().value).toBe('https://paulgraham.com/greatwork.html');
    expect(document.activeElement).toBe(go());
    expect(screen.getByText('Example link added: paulgraham.com/greatwork.html')).toBeTruthy();
    expect(
      screen.getByText('Example link added: paulgraham.com/greatwork.html').getAttribute('role'),
    ).toBe('status');
    expect(h.submit).not.toHaveBeenCalled();
  });
});

describe('Criterion 8: while waiting', () => {
  test('the button says Summarizing…, is aria-disabled (never disabled) and keeps the focus; the field is read-only', async () => {
    const h = await setup();
    await type('https://news.example.com/a');
    await press();
    expect(go().textContent).toBe('Summarizing…');
    expect(go().getAttribute('aria-disabled')).toBe('true');
    expect(go().disabled).toBe(false);
    expect(document.activeElement).toBe(go());
    expect(field().readOnly).toBe(true);
    expect(tone()).toBe('busy');
    expect(plateText()).toBe(WAITING);
    expect(plateLink()).toBe('news.example.com/a');
    expect(document.querySelector('.status-url')!.getAttribute('aria-hidden')).toBe('true');
    expect(h.calls).toHaveLength(1);
  });

  test('a second press does nothing, and "Try an example" does nothing', async () => {
    const h = await setup();
    await type('https://news.example.com/a');
    await press();
    await press();
    fireEvent.click(example());
    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(field().value).toBe('https://news.example.com/a');
    expect(example().getAttribute('aria-disabled')).toBe('true');
  });

  test('the wording changes after 10 s', async () => {
    await setup();
    await type('https://news.example.com/a');
    await press();
    await act(async () => vi.advanceTimersByTime(9_999));
    expect(plateText()).toBe(WAITING);
    await act(async () => vi.advanceTimersByTime(1));
    expect(plateText()).toBe(SLOW);
  });

  test('the page gives up at 60 s with its sentence, and does not retry', async () => {
    const h = await setup();
    await type('https://news.example.com/a');
    await press();
    await act(async () => vi.advanceTimersByTime(59_999));
    expect(h.calls[0].signal.aborted).toBe(false);
    await act(async () => vi.advanceTimersByTime(1));
    expect(h.calls[0].signal.aborted).toBe(true);
    expect(tone()).toBe('fail');
    expect(plateText()).toBe(GAVE_UP);
    expect(go().getAttribute('aria-disabled')).toBe('false');
    expect(field().readOnly).toBe(false);
    expect(field().value).toBe('https://news.example.com/a');
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(h.submit).toHaveBeenCalledTimes(1);
  });
});

describe('Criterion 3 on the page: where a sentence shows (spec 11.5)', () => {
  test('a link without a scheme gets https:// in front, and the field shows what was sent', async () => {
    const h = await setup();
    await type('paulgraham.com/greatwork.html');
    await press();
    expect(h.calls[0].url).toBe('https://paulgraham.com/greatwork.html');
    expect(field().value).toBe('https://paulgraham.com/greatwork.html');
  });

  test('an empty submit says so under the field, marks it invalid, and gives it the focus', async () => {
    const h = await setup();
    await type('   ');
    await press();
    expect(fieldError()).toBe('Paste a link to an article.');
    expect(document.getElementById('url-err')!.getAttribute('aria-live')).toBe('polite');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field());
    expect(tone()).toBe('');
    expect(h.submit).not.toHaveBeenCalled();
  });

  test('invalid_url shows under the field, with the focus on it, and the link stays', async () => {
    const h = await setup();
    await type('htp://news.example.com');
    await press();
    await h.answer({
      kind: 'failure',
      code: 'invalid_url',
      message: "That doesn't look like a link to a web page. Check it and try again.",
      field: true,
    });
    expect(fieldError()).toBe(
      "That doesn't look like a link to a web page. Check it and try again.",
    );
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('htp://news.example.com');
    expect(tone()).toBe('');
  });

  test('any other failure shows on the plate with its link on its own line; the link stays', async () => {
    const h = await setup();
    await type('https://news.example.com/app');
    await press();
    await h.answer({
      kind: 'failure',
      code: 'unreadable',
      message: 'No article text found. The page may need a login or JavaScript.',
      field: false,
    });
    expect(tone()).toBe('fail');
    expect(plateText()).toBe('No article text found. The page may need a login or JavaScript.');
    expect(plateLink()).toBe('news.example.com/app');
    expect(fieldError()).toBe('');
    expect(field().getAttribute('aria-invalid')).toBeNull();
    expect(field().value).toBe('https://news.example.com/app');
    expect(h.submit).toHaveBeenCalledTimes(1);
  });

  test('no connection', async () => {
    const h = await setup();
    await type('https://news.example.com/a');
    await press();
    await h.answer({ kind: 'offline' });
    expect(plateText()).toBe("Couldn't reach the server. Check your connection and try again.");
  });

  test('a new error clears the field error of the last submit', async () => {
    const h = await setup();
    await type('');
    await press();
    await type('https://news.example.com/a');
    await press();
    expect(fieldError()).toBe('');
    expect(field().getAttribute('aria-invalid')).toBeNull();
    await h.answer({ kind: 'offline' });
  });
});

describe('Success (spec 11.5)', () => {
  test('201: the new row is at the top of the list, tagged new', async () => {
    const h = await setup(page(1, 3));
    await type('https://news.example.com/a');
    await press();
    await h.answer({ kind: 'success', created: true, summary: rawRow(4) });
    expect(tone()).toBe('ok');
    expect(plateText()).toBe("Summarized. It's at the top of the list.");
    expect(titles()).toEqual(['Row 4', 'Row 3', 'Row 2', 'Row 1']);
    expect(tagsOf(4)).toEqual(['new']);
    expect(rowOf(4).classList.contains('is-new')).toBe(true);
  });

  test('200 on a loaded row: highlighted in place, tagged already summarized, nothing rebuilt', async () => {
    const h = await setup(page(1, 3));
    const before = rowOf(2);
    const other = rowOf(3);
    await type('https://proof.example/rows/2');
    await press();
    await h.answer({ kind: 'success', created: false, summary: rawRow(2) });
    expect(plateText()).toBe("Already summarized. It's highlighted in the list.");
    expect(titles()).toEqual(['Row 3', 'Row 2', 'Row 1']);
    expect(rowOf(2)).toBe(before);
    expect(rowOf(3)).toBe(other);
    expect(rowOf(2).classList.contains('is-hit')).toBe(true);
    expect(tagsOf(2)).toEqual(['already summarized']);
  });

  test('a later submission moves the mark: only the latest submission is tagged', async () => {
    const h = await setup(page(1, 3));
    await type('https://proof.example/rows/2');
    await press();
    await h.answer({ kind: 'success', created: false, summary: rawRow(2) });
    await press();
    await h.answer({ kind: 'success', created: true, summary: rawRow(4) });
    expect(tagsOf(2)).toEqual([]);
    expect(tagsOf(4)).toEqual(['new']);
  });

  test('a pinned row stays at the top through a rejoin whose first page leaves a gap', async () => {
    const h = await setup(page(101, 200));
    await type('https://proof.example/rows/50');
    await press();
    await h.answer({ kind: 'success', created: false, summary: rawRow(50) });
    // A full first page that does not reach the rows held: the list keeps that page only.
    await h.rejoin(page(301, 400));
    expect(titles()[0]).toBe('Row 50');
    expect(titles()[1]).toBe('Row 400');
    expect(titles()).toHaveLength(101);
    expect(tagsOf(50)).toEqual(['saved earlier']);
  });

  test('200 on a row older than the loaded ones: at the top, tagged saved earlier, for the visit, and not shown twice', async () => {
    const h = await setup(page(101, 200));
    h.older.push(page(1, 100));
    await type('https://proof.example/rows/50');
    await press();
    await h.answer({ kind: 'success', created: false, summary: rawRow(50) });
    expect(plateText()).toBe(
      'Already summarized. It was saved earlier and is shown at the top of the list.',
    );
    expect(titles()[0]).toBe('Row 50');
    expect(titles()[1]).toBe('Row 200');
    expect(tagsOf(50)).toEqual(['saved earlier']);

    // "Show older" pages from the last loaded row, and reaches row 50's place without a second copy.
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Show older' })));
    expect(titles()).toHaveLength(200);
    expect(titles().filter((t) => t === 'Row 50')).toHaveLength(1);
    expect(titles()[0]).toBe('Row 50');
    expect(titles().at(-1)).toBe('Row 1');

    // Another submission does not unpin it.
    await type('https://news.example.com/b');
    await press();
    await h.answer({ kind: 'success', created: true, summary: rawRow(201) });
    expect(titles().slice(0, 2)).toEqual(['Row 50', 'Row 201']);
    expect(tagsOf(50)).toEqual(['saved earlier']);
  });
});
