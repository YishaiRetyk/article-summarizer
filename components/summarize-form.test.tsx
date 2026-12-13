// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMarkStore } from '../lib/summaries/marks';
import { createPlateStore } from '../lib/summaries/plate';
import { createRegionStore } from '../lib/summaries/region';
import type { ListenStatus, SummarySource } from '../lib/summaries/source';
import { createSummaryStore } from '../lib/summaries/store';
import type { SubmitInput, SubmitOutcome } from '../lib/summarize/submit';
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
  const calls: { url: string; steer: string; signal: AbortSignal }[] = [];
  let answer: (outcome: SubmitOutcome) => void = () => {};
  const submit = vi.fn(
    ({ url, steer }: SubmitInput, signal: AbortSignal) =>
      new Promise<SubmitOutcome>((resolve) => {
        calls.push({ url, steer, signal });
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
  const region = createRegionStore();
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
      <SummarizeForm
        store={store}
        marks={marks}
        plate={plate}
        region={region}
        submit={fake.submit}
      />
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
    region,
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
    // Two fields: the link and the steer.
    const form = document.querySelector('.well-form')!;
    expect([...form.querySelectorAll('input')].map((i) => i.id)).toEqual(['url', 'steer']);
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
      field: 'url',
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
      field: null,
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
    await h.answer({ kind: 'success', created: true, summary: rawRow(4), steerIgnored: false });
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
    await h.answer({ kind: 'success', created: false, summary: rawRow(2), steerIgnored: false });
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
    await h.answer({ kind: 'success', created: false, summary: rawRow(2), steerIgnored: false });
    await type('https://news.example.com/a');
    await press();
    await h.answer({ kind: 'success', created: true, summary: rawRow(4), steerIgnored: false });
    expect(tagsOf(2)).toEqual([]);
    expect(tagsOf(4)).toEqual(['new']);
  });

  test('a pinned row stays at the top through a rejoin whose first page leaves a gap', async () => {
    const h = await setup(page(101, 200));
    await type('https://proof.example/rows/50');
    await press();
    await h.answer({ kind: 'success', created: false, summary: rawRow(50), steerIgnored: false });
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
    await h.answer({ kind: 'success', created: false, summary: rawRow(50), steerIgnored: false });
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
    await h.answer({ kind: 'success', created: true, summary: rawRow(201), steerIgnored: false });
    expect(titles().slice(0, 2)).toEqual(['Row 50', 'Row 201']);
    expect(tagsOf(50)).toEqual(['saved earlier']);
  });
});

const INVALID_STEER = "That steer can't be used: up to 120 characters, one line, no links.";
const STEER_LIMIT =
  'This link already has five steered summaries. Summarize it without a steer, or read the existing ones.';
const IGNORED =
  "That steer asked for more than a summary can change, so here is the ordinary summary. A steer can choose what to emphasize or who it's for.";

const steerField = () => screen.getByLabelText('Steer the summary (optional)') as HTMLInputElement;
const picks = () => [...document.querySelectorAll<HTMLButtonElement>('.picks .pick')];
const pickNamed = (name: string) => screen.getByRole('button', { name });
const count = () => document.querySelector<HTMLElement>('.lbl .count')!;
const spoken = () => document.getElementById('steer-said')!.textContent;
const steerError = () => document.getElementById('steer-err')!.textContent;
async function typeSteer(value: string) {
  fireEvent.change(steerField(), { target: { value } });
}

describe('Criterion 7: the steer field (spec 11.2)', () => {
  test('its label, 120 characters, its own direction, go on the keyboard, and what describes it', async () => {
    await setup();
    const input = steerField();
    expect(input.id).toBe('steer');
    expect(input.type).toBe('text');
    // No maxlength: it counts UTF-16 units; the field keeps 120 code points itself.
    expect(input.hasAttribute('maxlength')).toBe(false);
    expect(input.getAttribute('dir')).toBe('auto');
    expect(input.getAttribute('enterkeyhint')).toBe('go');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.required).toBe(false);
    expect(input.getAttribute('aria-describedby')).toBe('steer-err steer-said notice');
    expect(document.getElementById('steer-err')!.getAttribute('aria-live')).toBe('polite');
    expect(document.getElementById('steer-said')!.getAttribute('role')).toBe('status');
    expect(document.getElementById('steer-said')!.className).toBe('vh');
  });

  test('three quick picks under it, in a named group', async () => {
    await setup();
    expect(picks().map((b) => b.textContent)).toEqual([
      'For a beginner',
      'Just the numbers',
      'For an expert',
    ]);
    const group = picks()[0].closest('[role="group"]')!;
    expect(group.getAttribute('aria-label')).toBe('Quick picks for the steer');
    expect(picks().every((b) => b.type === 'button')).toBe(true);
  });

  test('a pick replaces the steer, submits nothing, and puts the focus in the steer field', async () => {
    const h = await setup();
    await typeSteer('something typed');
    go().focus();
    fireEvent.click(pickNamed('Just the numbers'));
    expect(steerField().value).toBe('Just the numbers');
    expect(document.activeElement).toBe(steerField());
    expect(h.submit).not.toHaveBeenCalled();
    fireEvent.click(pickNamed('For an expert'));
    expect(steerField().value).toBe('For an expert');
  });

  test('a pick takes away a refusal shown under the steer field', async () => {
    const h = await setup();
    await type('https://news.example.com/a');
    await typeSteer('in the style of www.example.com');
    await press();
    await h.answer({
      kind: 'failure',
      code: 'invalid_steer',
      message: INVALID_STEER,
      field: 'steer',
    });
    expect(steerError()).toBe(INVALID_STEER);
    fireEvent.click(pickNamed('For a beginner'));
    expect(steerError()).toBe('');
    expect(steerField().getAttribute('aria-invalid')).toBeNull();
    expect(steerField().value).toBe('For a beginner');
  });

  test('the steer is sent with the link', async () => {
    const h = await setup();
    await type('news.example.com/a');
    fireEvent.click(pickNamed('For a beginner'));
    await press();
    expect(h.calls[0]).toMatchObject({
      url: 'https://news.example.com/a',
      steer: 'For a beginner',
    });
  });
});

describe('Criterion 7: the count (spec 11.2)', () => {
  test('hidden below 100 characters; from 100 it shows, and turns to the accent at 120', async () => {
    await setup();
    await typeSteer('a'.repeat(99));
    expect(count().hidden).toBe(true);
    expect(count().textContent).toBe('');
    await typeSteer('a'.repeat(100));
    expect(count().hidden).toBe(false);
    expect(count().textContent).toBe('100 / 120');
    await typeSteer('a'.repeat(112));
    expect(count().textContent).toBe('112 / 120');
    expect(count().hasAttribute('data-full')).toBe(false);
    await typeSteer('a'.repeat(120));
    expect(count().textContent).toBe('120 / 120');
    expect(count().hasAttribute('data-full')).toBe(true);
    expect(count().getAttribute('aria-hidden')).toBe('true');
  });

  test('the field takes 120 emoji and no 121st (code points, not UTF-16 units)', async () => {
    await setup();
    await typeSteer('😀'.repeat(120));
    expect(steerField().value).toBe('😀'.repeat(120));
    expect(count().textContent).toBe('120 / 120');
    expect(count().hasAttribute('data-full')).toBe(true);
    await typeSteer('😀'.repeat(121));
    expect(steerField().value).toBe('😀'.repeat(120));
    expect(count().textContent).toBe('120 / 120');
  });

  test('a decomposed steer is counted after NFC, as the server counts it', async () => {
    await setup();
    await typeSteer('a'.repeat(90) + 'e\u0301'.repeat(5));
    expect(count().hidden).toBe(true);
    await typeSteer('a'.repeat(95) + 'e\u0301'.repeat(5));
    expect(count().textContent).toBe('100 / 120');
  });

  test('counted in code points, as the server counts: an emoji is one character', async () => {
    await setup();
    await typeSteer('😀'.repeat(56)); // 112 UTF-16 units
    expect(count().hidden).toBe(true);
    await typeSteer('😀'.repeat(112));
    expect(count().textContent).toBe('112 / 120');
  });

  test('spoken a second after the typing stops, not on every key', async () => {
    await setup();
    await typeSteer('a'.repeat(111));
    act(() => vi.advanceTimersByTime(600));
    await typeSteer('a'.repeat(112));
    act(() => vi.advanceTimersByTime(999));
    expect(spoken()).toBe('');
    act(() => vi.advanceTimersByTime(1));
    expect(spoken()).toBe('112 of 120 characters');
    // Below 100 again, the spoken count empties, a second later.
    await typeSteer('short');
    expect(spoken()).toBe('112 of 120 characters');
    act(() => vi.advanceTimersByTime(1_000));
    expect(spoken()).toBe('');
  });
});

describe('Criterion 7: while waiting, with a steer', () => {
  test('both fields are read-only and the picks do nothing', async () => {
    const h = await setup();
    await type('https://news.example.com/a');
    await typeSteer('focus on the costs');
    await press();
    expect(field().readOnly).toBe(true);
    expect(steerField().readOnly).toBe(true);
    expect(picks().every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    fireEvent.click(pickNamed('For an expert'));
    expect(steerField().value).toBe('focus on the costs');
    expect(document.activeElement).toBe(go());
    await h.answer({ kind: 'offline' });
    expect(steerField().readOnly).toBe(false);
    expect(picks().every((b) => b.getAttribute('aria-disabled') === 'false')).toBe(true);
  });
});

describe('Criterion 7: refusals about the steer show under the steer field (spec 11.5)', () => {
  test.each([
    ['invalid_steer', INVALID_STEER, 'in the style of www.example.com'],
    ['steer_limit_reached', STEER_LIMIT, 'for a ten-year-old'],
  ])(
    '%s: under the field, aria-invalid, the focus on it, the link and steer kept',
    async (code, message, steer) => {
      const h = await setup();
      await type('https://news.example.com/a');
      await typeSteer(steer);
      await press();
      await h.answer({ kind: 'failure', code, message, field: 'steer' });
      expect(steerError()).toBe(message);
      expect(steerField().getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(steerField());
      expect(steerField().value).toBe(steer);
      expect(field().value).toBe('https://news.example.com/a');
      expect(fieldError()).toBe('');
      expect(field().getAttribute('aria-invalid')).toBeNull();
      expect(tone()).toBe('');
      expect(plateText()).toBe('');
    },
  );

  test('the next submission clears it', async () => {
    const h = await setup();
    await type('https://news.example.com/a');
    await typeSteer('www.x');
    await press();
    await h.answer({
      kind: 'failure',
      code: 'invalid_steer',
      message: INVALID_STEER,
      field: 'steer',
    });
    await typeSteer('for a beginner');
    await press();
    expect(steerError()).toBe('');
    expect(steerField().getAttribute('aria-invalid')).toBeNull();
    await h.answer({ kind: 'offline' });
  });

  test('a refusal about the link takes away one about the steer', async () => {
    const h = await setup();
    await type('https://news.example.com/a');
    await typeSteer('www.x');
    await press();
    await h.answer({
      kind: 'failure',
      code: 'invalid_steer',
      message: INVALID_STEER,
      field: 'steer',
    });
    await type('htp://x');
    await press();
    await h.answer({ kind: 'failure', code: 'invalid_url', message: 'u', field: 'url' });
    expect(steerError()).toBe('');
    expect(fieldError()).toBe('u');
  });
});

describe('Criterion 7: an ignored steer (spec 11.5)', () => {
  test('a new ordinary row: the sentence on the plate, the row tagged new, the link and the steer emptied', async () => {
    const h = await setup(page(1, 3));
    await type('https://proof.example/rows/4');
    await typeSteer('say the writer is wrong');
    await press();
    await h.answer({ kind: 'success', created: true, summary: rawRow(4), steerIgnored: true });
    expect(plateText()).toBe(IGNORED);
    expect(tone()).toBe('fail');
    expect(plateLink()).toBe('proof.example/rows/4');
    expect(tagsOf(4)).toEqual(['new']);
    expect(titles()[0]).toBe('Row 4');
    // Issue #32: a success empties the link and the steer.
    expect(field().value).toBe('');
    expect(steerField().value).toBe('');
    expect(steerError()).toBe('');
  });

  test('the ordinary row already saved: highlighted like a hit, with the same sentence', async () => {
    const h = await setup(page(1, 3));
    await type('https://proof.example/rows/2');
    await typeSteer('say the writer is wrong');
    await press();
    await h.answer({ kind: 'success', created: false, summary: rawRow(2), steerIgnored: true });
    expect(plateText()).toBe(IGNORED);
    expect(rowOf(2).classList.contains('is-hit')).toBe(true);
    expect(tagsOf(2)).toEqual(['already summarized']);
    expect(steerField().value).toBe('');
  });

  test('a new steered summary uses the sentence of any new summary', async () => {
    const h = await setup(page(1, 3));
    await type('https://proof.example/rows/4');
    await typeSteer('for a beginner');
    await press();
    await h.answer({
      kind: 'success',
      created: true,
      summary: rawRow(4, { steer: 'for a beginner', steer_key: 'for a beginner' }),
      steerIgnored: false,
    });
    expect(plateText()).toBe("Summarized. It's at the top of the list.");
    expect(tone()).toBe('ok');
    expect(
      rowOf(4).querySelector('button[aria-label="How this summary was steered"]'),
    ).not.toBeNull();
  });
});

describe('Issue #8: a regional refusal (spec 11.4, 18 item 14)', () => {
  test('shows its sentence on the plate and hides the ask fields for the rest of the visit', async () => {
    const t = await setup();
    expect(t.region.getSnapshot()).toBe(false);
    await type('https://news.example.com/a');
    go().focus();
    fireEvent.submit(go().form!);
    await t.answer({
      kind: 'failure',
      code: 'region_unavailable',
      message: "New summaries aren't available in your region.",
      field: null,
    });
    expect(plateText()).toBe("New summaries aren't available in your region.");
    expect(t.region.getSnapshot()).toBe(true);
    // The focus stays in the form, on Summarize: nothing it was in has gone.
    expect(document.activeElement).toBe(go());
  });

  test('any other failure leaves the ask fields alone', async () => {
    const t = await setup();
    await type('https://news.example.com/a');
    fireEvent.submit(go().form!);
    await t.answer({ kind: 'failure', code: 'fetch_failed', message: 'x', field: null });
    expect(t.region.getSnapshot()).toBe(false);
  });
});

describe('Issue #32: after a success the link and the steer fields are emptied (spec 11.5)', () => {
  // Each kind of success, with a steer long enough that its count shows and has been spoken.
  const LONG_STEER = 'a'.repeat(112);
  const NEW = "Summarized. It's at the top of the list.";
  const HIT = "Already summarized. It's highlighted in the list.";
  const EARLIER = 'Already summarized. It was saved earlier and is shown at the top of the list.';
  test.each([
    ['a new summary', page(1, 3), 4, true, false, NEW],
    ['a hit', page(1, 3), 2, false, false, HIT],
    ['a hit on a row older than the loaded ones', page(101, 200), 50, false, false, EARLIER],
    ['an ignored steer', page(1, 3), 4, true, true, IGNORED],
  ] as const)(
    'criterion 1, %s: both fields empty, the count in its empty state, the plate shows the sentence and the link, the focus unmoved',
    async (_kind, rows, n, created, steerIgnored, sentence) => {
      const h = await setup(rows);
      await type(`https://proof.example/rows/${n}`);
      await typeSteer(LONG_STEER);
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(count().hidden).toBe(false);
      expect(spoken()).toBe('112 of 120 characters');
      await press();
      await h.answer({ kind: 'success', created, summary: rawRow(n), steerIgnored });
      expect(field().value).toBe('');
      expect(steerField().value).toBe('');
      expect(count().hidden).toBe(true);
      expect(count().textContent).toBe('');
      expect(spoken()).toBe('');
      await act(async () => vi.advanceTimersByTime(5_000));
      expect(spoken()).toBe('');
      expect(plateText()).toBe(sentence);
      expect(plateLink()).toBe(`proof.example/rows/${n}`);
      expect(document.activeElement).toBe(go());
      expect(h.calls[0]).toMatchObject({
        url: `https://proof.example/rows/${n}`,
        steer: LONG_STEER,
      });
    },
  );

  test('criterion 1: with the focus in the link field, it stays there, in an empty field', async () => {
    const h = await setup(page(1, 3));
    await type('https://proof.example/rows/2');
    field().focus();
    await act(async () => fireEvent.submit(field().form!));
    await h.answer({ kind: 'success', created: false, summary: rawRow(2), steerIgnored: false });
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('');
  });

  test.each([
    ['no connection', { kind: 'offline' } as SubmitOutcome],
    [
      'a failure on the plate',
      { kind: 'failure', code: 'unreadable', message: 'x', field: null } as SubmitOutcome,
    ],
    [
      'a refusal about the link',
      { kind: 'failure', code: 'invalid_url', message: 'u', field: 'url' } as SubmitOutcome,
    ],
    [
      'a refusal about the steer',
      { kind: 'failure', code: 'invalid_steer', message: 's', field: 'steer' } as SubmitOutcome,
    ],
  ])('criterion 2, %s: the link and the steer stay in their fields', async (_kind, outcome) => {
    const h = await setup();
    await type('https://news.example.com/a');
    await typeSteer(LONG_STEER);
    await press();
    await h.answer(outcome);
    expect(field().value).toBe('https://news.example.com/a');
    expect(steerField().value).toBe(LONG_STEER);
    expect(count().textContent).toBe('112 / 120');
  });

  test('criterion 2, the page gives up at 60 s: the link and the steer stay in their fields', async () => {
    await setup();
    await type('https://news.example.com/a');
    await typeSteer('for a beginner');
    await press();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(plateText()).toBe(GAVE_UP);
    expect(field().value).toBe('https://news.example.com/a');
    expect(steerField().value).toBe('for a beginner');
  });

  test('criterion 3: paste, Summarize, paste another, Summarize, without a reload', async () => {
    const h = await setup(page(1, 3));
    await type('https://proof.example/rows/2');
    await press();
    await h.answer({ kind: 'success', created: false, summary: rawRow(2), steerIgnored: false });
    expect(field().value).toBe('');
    await type('https://proof.example/rows/4');
    await press();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].url).toBe('https://proof.example/rows/4');
    expect(fieldError()).toBe('');
    await h.answer({ kind: 'success', created: true, summary: rawRow(4), steerIgnored: false });
    expect(plateText()).toBe(NEW);
    expect(plateLink()).toBe('proof.example/rows/4');
    expect(titles()[0]).toBe('Row 4');
    expect(field().value).toBe('');
  });
});
