// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createAnswerStore, type AnswerStore } from '../lib/follow-up/answers';
import type { AskOutcome } from '../lib/follow-up/ask';
import type { ListenStatus, SummarySource } from '../lib/summaries/source';
import { createRegionStore, type RegionStore } from '../lib/summaries/region';
import { createSummaryStore } from '../lib/summaries/store';
import { parseSummary, type Summary } from '../lib/summaries/summary';
import { FollowUpProvider } from './ask-column';
import { SummaryList } from './summary-list';
import { SummaryRow } from './summary-row';
import { page, rawRow } from './test-rows';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A fake route: each question waits until the test settles it. */
function fakeAsk() {
  const pending: {
    summaryId: string;
    question: string;
    signal: AbortSignal;
    settle: (outcome: AskOutcome) => Promise<void>;
  }[] = [];
  const ask = vi.fn(
    (input: { summaryId: string; question: string }, signal: AbortSignal) =>
      new Promise<AskOutcome>((resolve) => {
        const entry = {
          ...input,
          signal,
          settle: (outcome: AskOutcome) =>
            act(async () => {
              resolve(outcome);
            }),
        };
        pending.push(entry);
        signal.addEventListener('abort', () => resolve({ kind: 'aborted' }));
      }),
  );
  return { ask, pending };
}

function summary(n = 1, extra: Record<string, unknown> = {}): Summary {
  const s = parseSummary(rawRow(n, extra));
  if (!s) throw new Error('test row did not parse');
  return s;
}

function show(
  rows: Summary[],
  answers: AnswerStore = createAnswerStore(),
  region: RegionStore = createRegionStore(),
) {
  const route = fakeAsk();
  render(
    <FollowUpProvider answers={answers} ask={route.ask} region={region}>
      <ol className="list">
        {rows.map((s) => (
          <SummaryRow key={s.id} summary={s} />
        ))}
      </ol>
    </FollowUpProvider>,
  );
  return { ...route, answers, region };
}

const column = (s: Summary) => document.getElementById(`s-${s.id}`)!.querySelector('.ask')!;
const field = (s: Summary) => document.getElementById(`q-${s.id}`) as HTMLInputElement;
const askButton = (s: Summary) => column(s).querySelector('.ask-form button') as HTMLButtonElement;
const statusOf = (s: Summary) => document.getElementById(`st-${s.id}`)!;
const out = (s: Summary) => column(s).querySelector('.ask-out') as HTMLElement;
const form = (s: Summary) => column(s).querySelector('.ask-form') as HTMLFormElement;

/** Types a question and presses Ask by keyboard: the focus is on the button. */
async function askByKeyboard(s: Summary, question: string) {
  fireEvent.change(field(s), { target: { value: question } });
  askButton(s).focus();
  await act(async () => {
    fireEvent.submit(form(s));
  });
}

describe('The follow-up column (spec 11.4, 11.7)', () => {
  test('label, field, Ask, and the two lines about answers', () => {
    const s = summary();
    show([s]);
    const input = screen.getByRole('textbox', { name: 'Ask about this article' });
    expect(input).toBe(field(s));
    // No maxlength: it counts UTF-16 units; the field keeps 300 characters as the server counts.
    expect(input.hasAttribute('maxlength')).toBe(false);
    expect(input.getAttribute('dir')).toBe('auto');
    expect(input.getAttribute('lang')).toBe('');
    expect(input.getAttribute('enterkeyhint')).toBe('send');
    // Described by its row's title and the two lines about answers.
    expect(input.getAttribute('aria-describedby')).toBe(`t-${s.id} h-${s.id} f-${s.id}`);
    expect(document.getElementById(`h-${s.id}`)!.textContent).toBe(
      'Answered from the article only.',
    );
    expect(document.getElementById(`f-${s.id}`)!.textContent).toBe(
      "Only you see answers. They aren't saved.",
    );
    expect(askButton(s).textContent).toBe('Ask');
    expect(statusOf(s).getAttribute('role')).toBe('status');
    expect(out(s).hidden).toBe(true);
  });

  test('interface text in a right-to-left row stays English and left to right', () => {
    const s = summary(1, { language: 'he', title: 'כותרת' });
    show([s]);
    expect(column(s).getAttribute('lang')).toBe('en');
    for (const el of column(s).querySelectorAll(
      'label > span, .ask-hint > span, .ask-foot > span > span',
    )) {
      expect(el.getAttribute('dir')).toBe('ltr');
    }
  });

  test('an empty question is refused by the page: the sentence under the field, the focus on it', async () => {
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, '   ');
    expect(route.ask).not.toHaveBeenCalled();
    expect(statusOf(s).textContent).toBe('Ask one question of up to 300 characters.');
    expect(field(s).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field(s));
  });
});

describe('The field counts as the server does: code points after NFC (spec 7.1 step 2)', () => {
  test('300 emoji stay whole; a 301st is not taken', () => {
    const s = summary();
    show([s]);
    fireEvent.change(field(s), { target: { value: '😀'.repeat(300) } });
    expect([...field(s).value]).toHaveLength(300);
    fireEvent.change(field(s), { target: { value: '😀'.repeat(301) } });
    expect(field(s).value).toBe('😀'.repeat(300));
  });

  test('300 decomposed letters (600 code points, 300 after NFC) are kept as typed', () => {
    const s = summary();
    show([s]);
    const decomposed = 'e\u0301'.repeat(300);
    fireEvent.change(field(s), { target: { value: decomposed } });
    expect(field(s).value).toBe(decomposed);
    fireEvent.change(field(s), { target: { value: `${decomposed}x` } });
    expect(field(s).value.normalize('NFC')).toHaveLength(300);
  });
});

describe('Criterion 8: asking by keyboard never drops the focus', () => {
  test('while waiting the field is read-only and Ask is aria-disabled, keeps the focus, ignores a second press', async () => {
    vi.useFakeTimers();
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'Who built it?');
    expect(route.ask).toHaveBeenCalledTimes(1);
    expect(route.pending[0]).toMatchObject({ summaryId: s.id, question: 'Who built it?' });
    expect(column(s).getAttribute('data-s')).toBe('waiting');
    expect(field(s).readOnly).toBe(true);
    expect(askButton(s).getAttribute('aria-disabled')).toBe('true');
    expect(askButton(s).disabled).toBe(false);
    expect(document.activeElement).toBe(askButton(s));
    expect(statusOf(s).textContent).toBe('Finding the answer in the article…');

    await act(async () => {
      fireEvent.submit(form(s));
    });
    expect(route.ask).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(statusOf(s).textContent).toBe('Still looking…');
    expect(document.activeElement).toBe(askButton(s));
  });

  test("the focus moves to the answer when it lands, from anywhere in the row's form", async () => {
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'Who built it?');
    await route.pending[0].settle({ kind: 'answered', text: 'The council.', language: 'en' });
    expect(document.activeElement).toBe(out(s));
    expect(out(s).getAttribute('role')).toBe('region');
    expect(out(s).getAttribute('aria-label')).toBe('Answer');
    expect(out(s).tabIndex).toBe(-1);
  });

  test('a focus that has moved on is left alone', async () => {
    const s = summary();
    const t = summary(2);
    const route = show([s, t]);
    await askByKeyboard(s, 'Who built it?');
    field(t).focus();
    await route.pending[0].settle({ kind: 'answered', text: 'The council.', language: 'en' });
    expect(document.activeElement).toBe(field(t));
  });

  test('a failure leaves the form, and the focus, where they were', async () => {
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'Who built it?');
    await route.pending[0].settle({
      kind: 'failure',
      code: 'llm_failed',
      message: "That question couldn't be answered. Try again.",
    });
    expect(document.activeElement).toBe(askButton(s));
    expect(askButton(s).getAttribute('aria-disabled')).toBe('false');
  });
});

describe('Criterion 6: the answer on the page', () => {
  test('an answer takes the field\'s place under "You asked: …", in its own language', async () => {
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'מי בנה אותה?');
    await route.pending[0].settle({ kind: 'answered', text: 'המועצה.', language: 'he' });
    expect(form(s).hidden).toBe(true);
    expect(out(s).hidden).toBe(false);
    const caption = out(s).querySelector('.ask-q')!;
    expect(caption.textContent).toBe('You asked: מי בנה אותה?');
    expect(caption.getAttribute('dir')).toBe('auto');
    expect(caption.querySelector('span[lang="he"]')!.textContent).toBe('מי בנה אותה?');
    const text = out(s).querySelector('.ask-a')!;
    expect(text.textContent).toBe('המועצה.');
    expect(text.getAttribute('lang')).toBe('he');
    expect(text.getAttribute('dir')).toBe('rtl');
    // "Answer ready." is said in the status region; the answer itself is outside it.
    expect(statusOf(s).textContent).toBe('Answer ready.');
    expect(statusOf(s).contains(text)).toBe(false);
    expect(column(s).querySelector('.ask-src')!.hasAttribute('hidden')).toBe(false);
  });

  test('not answered: "The article doesn\'t answer that."', async () => {
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'Who wrote it?');
    await route.pending[0].settle({ kind: 'not_answered', language: 'en' });
    expect(out(s).querySelector('.ask-a')!.textContent).toBe("The article doesn't answer that.");
    expect(out(s).querySelector('.ask-a')!.classList.contains('is-none')).toBe(true);
    expect(out(s).querySelector('.ask-q')!.textContent).toBe('You asked: Who wrote it?');
  });

  test('a failure: the sentence under the field, the question back in it', async () => {
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'Who built it?');
    await route.pending[0].settle({
      kind: 'failure',
      code: 'text_unavailable',
      message: "Follow-ups aren't available for this summary.",
    });
    expect(form(s).hidden).toBe(false);
    expect(field(s).value).toBe('Who built it?');
    expect(field(s).readOnly).toBe(false);
    expect(statusOf(s).querySelector('.ask-msg')!.textContent).toBe(
      "Follow-ups aren't available for this summary.",
    );
    expect(field(s).getAttribute('aria-describedby')).toContain(`st-${s.id}`);
  });

  test('the page gives up at 40 s, and says so; no connection says so too', async () => {
    vi.useFakeTimers();
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'Who built it?');
    await act(async () => {
      vi.advanceTimersByTime(40_000);
    });
    expect(route.pending[0].signal.aborted).toBe(true);
    expect(statusOf(s).textContent).toBe('No answer after 40 seconds. Try again.');
    expect(field(s).value).toBe('Who built it?');

    await askByKeyboard(s, 'Again?');
    await route.pending[1].settle({ kind: 'offline' });
    expect(statusOf(s).textContent).toBe(
      "Couldn't reach the server. Check your connection and try again.",
    );
  });

  test('"Ask another" restores an empty, focused field and discards the answer', async () => {
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'Who built it?');
    await route.pending[0].settle({ kind: 'answered', text: 'The council.', language: 'en' });
    const again = screen.getByRole('button', { name: 'Ask another' });
    await act(async () => {
      fireEvent.click(again);
    });
    expect(form(s).hidden).toBe(false);
    expect(out(s).hidden).toBe(true);
    expect(field(s).value).toBe('');
    expect(document.activeElement).toBe(field(s));
    expect(route.answers.get(s.id)).toBeUndefined();
    expect(screen.queryByText('The council.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask another' })).toBeNull();
  });

  test("answers live only in the page's memory: a reload (a new page) has none, and nothing is stored", async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const s = summary();
    const route = show([s]);
    await askByKeyboard(s, 'Who built it?');
    await route.pending[0].settle({ kind: 'answered', text: 'The council.', language: 'en' });
    expect(screen.getByText('The council.')).toBeTruthy();
    expect(setItem).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');

    // A reload: the page's memory starts empty.
    cleanup();
    show([s]);
    expect(screen.queryByText('The council.')).toBeNull();
    expect(form(s).hidden).toBe(false);
    expect(field(s).value).toBe('');
  });

  test('two rows can wait at once, one question at a time per row', async () => {
    const s = summary(1);
    const t = summary(2);
    const route = show([s, t]);
    await askByKeyboard(s, 'First?');
    await askByKeyboard(t, 'Second?');
    expect(route.ask).toHaveBeenCalledTimes(2);
    expect(column(s).getAttribute('data-s')).toBe('waiting');
    expect(column(t).getAttribute('data-s')).toBe('waiting');
    await route.pending[1].settle({ kind: 'answered', text: 'Two.', language: 'en' });
    await route.pending[0].settle({ kind: 'answered', text: 'One.', language: 'en' });
    expect(out(s).querySelector('.ask-a')!.textContent).toBe('One.');
    expect(out(t).querySelector('.ask-a')!.textContent).toBe('Two.');
  });
});

describe('Criterion 7: a new summary arriving leaves every follow-up as it was', () => {
  function fakeSource() {
    let onInsert: (raw: unknown) => void = () => {};
    let onStatus: (s: ListenStatus) => void = () => {};
    const source: SummarySource = {
      readPage: async () => page(1, 3),
      listen(i, st) {
        onInsert = i;
        onStatus = st;
        return () => {};
      },
    };
    return {
      source,
      insert: (raw: unknown) => act(async () => onInsert(raw)),
      subscribed: () => act(async () => onStatus('SUBSCRIBED')),
    };
  }

  test('an answer, a failure and a half-typed question, with the focus in it', async () => {
    const fake = fakeSource();
    const route = fakeAsk();
    const answers = createAnswerStore();
    render(
      <FollowUpProvider answers={answers} ask={route.ask}>
        <SummaryList source={fake.source} store={createSummaryStore()} />
      </FollowUpProvider>,
    );
    await fake.subscribed();
    const [one, two, three] = [summary(1), summary(2), summary(3)];

    await askByKeyboard(three, 'Answered?');
    await route.pending[0].settle({ kind: 'answered', text: 'Yes, answered.', language: 'en' });
    await askByKeyboard(two, 'Failed?');
    await route.pending[1].settle({
      kind: 'failure',
      code: 'llm_busy',
      message: 'Answers are busy. Try again in a minute.',
    });
    fireEvent.change(field(one), { target: { value: 'Half-typ' } });
    field(one).focus();
    const nodes = [one, two, three].map((s) => document.getElementById(`s-${s.id}`));
    const answerNode = out(three).querySelector('.ask-a');

    await fake.insert(rawRow(4));

    expect(document.querySelectorAll('.list > li')).toHaveLength(4);
    expect([one, two, three].map((s) => document.getElementById(`s-${s.id}`))).toEqual(nodes);
    expect(out(three).querySelector('.ask-a')).toBe(answerNode);
    expect(answerNode!.textContent).toBe('Yes, answered.');
    expect(statusOf(two).textContent).toBe('Answers are busy. Try again in a minute.');
    expect(field(two).value).toBe('Failed?');
    expect(field(one).value).toBe('Half-typ');
    expect(document.activeElement).toBe(field(one));
    // The new row has its own idle column.
    expect(field(summary(4)).value).toBe('');
  });

  test('a reconnect (a second SUBSCRIBED re-reading the first page) and "Show older" leave them too', async () => {
    let onStatus: (st: ListenStatus) => void = () => {};
    // The first page is full (100 rows), so "Show older" is offered; the re-read after the
    // reconnect brings one newer row; "Show older" brings the two oldest.
    const reads = [page(3, 102), page(4, 103), page(1, 2)];
    const source: SummarySource = {
      readPage: async () => reads.shift() ?? [],
      listen(_insert, st) {
        onStatus = st;
        return () => {};
      },
    };
    const route = fakeAsk();
    render(
      <FollowUpProvider answers={createAnswerStore()} ask={route.ask}>
        <SummaryList source={source} store={createSummaryStore()} />
      </FollowUpProvider>,
    );
    await act(async () => onStatus('SUBSCRIBED'));
    const [answered, failed, typed] = [summary(102), summary(101), summary(100)];
    await askByKeyboard(answered, 'Answered?');
    await route.pending[0].settle({ kind: 'answered', text: 'Yes, answered.', language: 'en' });
    await askByKeyboard(failed, 'Failed?');
    await route.pending[1].settle({
      kind: 'failure',
      code: 'llm_busy',
      message: 'Answers are busy. Try again in a minute.',
    });
    fireEvent.change(field(typed), { target: { value: 'Half-typ' } });
    field(typed).focus();
    const nodes = [answered, failed, typed].map((s) => document.getElementById(`s-${s.id}`));

    const unchanged = () => {
      expect([answered, failed, typed].map((s) => document.getElementById(`s-${s.id}`))).toEqual(
        nodes,
      );
      expect(out(answered).querySelector('.ask-a')!.textContent).toBe('Yes, answered.');
      expect(statusOf(failed).textContent).toBe('Answers are busy. Try again in a minute.');
      expect(field(failed).value).toBe('Failed?');
      expect(field(typed).value).toBe('Half-typ');
    };

    // The channel is cut and rejoins: the first page is read again and merged.
    await act(async () => onStatus('CLOSED'));
    await act(async () => onStatus('SUBSCRIBED'));
    expect(document.getElementById(`s-${summary(103).id}`)).not.toBeNull();
    unchanged();
    expect(document.activeElement).toBe(field(typed));

    // "Show older" pages in the two oldest rows below.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    });
    expect(document.getElementById(`s-${summary(1).id}`)).not.toBeNull();
    unchanged();
  });
});

describe('Issue #8: a regional refusal (spec 7.3, 11.4, 18 item 14)', () => {
  const SENTENCE = "Follow-up questions aren't available in your region.";

  test("the refused row shows 7.3's sentence in place of its field; every other row's ask column is hidden", async () => {
    const [a, b] = [summary(1), summary(2)];
    const t = show([a, b]);
    await askByKeyboard(a, 'Who approved it?');
    await t.pending[0].settle({ kind: 'failure', code: 'region_unavailable', message: SENTENCE });
    expect(t.region.getSnapshot()).toBe(true);
    // The row where the refusal happened: its column stays, the sentence is visible, the field is gone.
    expect(column(a).hasAttribute('hidden')).toBe(false);
    expect(statusOf(a).textContent).toBe(SENTENCE);
    expect(statusOf(a).closest('[hidden]')).toBeNull();
    expect(form(a).hasAttribute('hidden')).toBe(true);
    // Every other row: no ask field at all.
    expect(column(b).hasAttribute('hidden')).toBe(true);
  });

  test('the focus, which was on Ask, moves to the sentence and is not lost', async () => {
    const [a] = [summary(1)];
    const t = show([a]);
    await askByKeyboard(a, 'Who approved it?');
    await t.pending[0].settle({ kind: 'failure', code: 'region_unavailable', message: SENTENCE });
    const message = statusOf(a).querySelector('.ask-msg') as HTMLElement;
    expect(document.activeElement).toBe(message);
    expect(document.activeElement).not.toBe(document.body);
  });

  test('a refusal from the summary route hides every ask column (its sentence is on the plate)', async () => {
    const region = createRegionStore();
    const [a, b] = [summary(1), summary(2)];
    show([a, b], createAnswerStore(), region);
    await act(async () => region.refuse());
    expect(column(a).hasAttribute('hidden')).toBe(true);
    expect(column(b).hasAttribute('hidden')).toBe(true);
  });

  test('another failure leaves the ask fields shown', async () => {
    const [a] = [summary(1)];
    const t = show([a]);
    await askByKeyboard(a, 'Who approved it?');
    await t.pending[0].settle({ kind: 'failure', code: 'llm_busy', message: 'x' });
    expect(t.region.getSnapshot()).toBe(false);
    expect(column(a).hasAttribute('hidden')).toBe(false);
    expect(form(a).hasAttribute('hidden')).toBe(false);
  });
});
