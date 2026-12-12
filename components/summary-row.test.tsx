// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { parseSummary, type Summary } from '../lib/summaries/summary';
import { SummaryRow } from './summary-row';
import { rawRow } from './test-rows';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function summary(extra: Record<string, unknown> = {}): Summary {
  const s = parseSummary(rawRow(1, extra));
  if (!s) throw new Error('test row did not parse');
  return s;
}

const show = (s: Summary) => {
  render(
    <ol>
      <SummaryRow summary={s} />
    </ol>,
  );
  return document.getElementById(`s-${s.id}`)!;
};

const HEBREW = {
  url: 'https://www.geektime.co.il/weizmann-institute-laser-camera-audio-reconstruction-cvpr-2026/',
  title: 'חוקרים ישראלים הצליחו להפוך כל חפץ למיקרופון',
  language: 'he',
};

describe('a row (spec 11.3)', () => {
  test('lang and dir come from the language: rtl for he, never dir="auto"', () => {
    const li = show(summary(HEBREW));
    expect(li.tagName).toBe('LI');
    expect(li.getAttribute('lang')).toBe('he');
    expect(li.getAttribute('dir')).toBe('rtl');
  });

  test('an English row is ltr', () => {
    const li = show(summary());
    expect(li.getAttribute('lang')).toBe('en');
    expect(li.getAttribute('dir')).toBe('ltr');
  });

  test('interface text inside a right-to-left row stays English and left to right', () => {
    const li = show(summary({ ...HEBREW, truncated: true }));
    for (const el of li.querySelectorAll('.meta-src, .bar-end')) {
      expect(el.getAttribute('lang')).toBe('en');
    }
    for (const el of li.querySelectorAll('.host, time, .tag, .copy-btn, .copy-say')) {
      expect(el.getAttribute('dir'), el.className || el.tagName).toBe('ltr');
    }
  });

  test('source bar: the host derived from the URL, and the time', () => {
    const li = show(summary(HEBREW));
    expect(li.querySelector('.host')?.textContent).toBe('geektime.co.il');
    expect(li.querySelector('time')?.getAttribute('datetime')).toBe(rawRow(1).created_at);
    expect(li.querySelector('time')?.textContent).toMatch(/^\d{1,2} Dec, \d\d:\d\d$/);
  });

  test('the title is a link to a new tab, with rel and a hidden " (opens in new tab)"', () => {
    const li = show(summary());
    const a = li.querySelector('h2.title a')!;
    expect(a.getAttribute('href')).toBe('https://proof.example/rows/1');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer nofollow ugc');
    expect(a.querySelector('.vh')?.textContent).toBe(' (opens in new tab)');
  });

  test('the takeaway, then three numbered key points', () => {
    const li = show(summary());
    expect(li.querySelector('.takeaway')?.textContent).toBe('Takeaway 1.');
    const points = li.querySelectorAll('ol.points > li');
    expect([...points].map((p) => p.textContent)).toEqual(['Point 1a.', 'Point 1b.', 'Point 1c.']);
  });

  test('"first part only" on a truncated row, and on no other', () => {
    expect(show(summary({ truncated: true })).querySelector('.tag')?.textContent).toBe(
      'first part only',
    );
    cleanup();
    expect(show(summary()).querySelector('.tag')).toBeNull();
  });

  test('the follow-up column is the last part of every row (spec 11.4)', () => {
    const li = show(summary());
    expect(li.lastElementChild?.classList.contains('ask')).toBe(true);
    expect(li.querySelectorAll('.ask')).toHaveLength(1);
  });
});

describe('the info control of a steered row', () => {
  const steer = 'for someone who heats their home with oil <b>';
  const tipText = () => document.querySelector('.info-tip')?.textContent ?? '';

  test('an unsteered row has none', () => {
    show(summary());
    expect(screen.queryByRole('button', { name: 'How this summary was steered' })).toBeNull();
  });

  test('hover opens it and leaving closes it; the steer is plain text in <bdi dir="auto">', () => {
    show(summary({ steer, steer_key: steer }));
    const button = screen.getByRole('button', { name: 'How this summary was steered' });
    expect(tipText()).toBe('');
    fireEvent.pointerEnter(button.parentElement!, { pointerType: 'mouse' });
    expect(tipText()).toBe(`Steered by a visitor: ${steer}`);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const bdi = document.querySelector('.info-tip bdi')!;
    expect(bdi.getAttribute('dir')).toBe('auto');
    expect(bdi.textContent).toBe(steer);
    expect(bdi.children).toHaveLength(0); // plain text: the <b> is not markup
    fireEvent.pointerLeave(button.parentElement!, { pointerType: 'mouse' });
    expect(tipText()).toBe('');
  });

  test('keyboard focus opens it, and leaving closes it', () => {
    show(summary({ steer, steer_key: steer }));
    const button = screen.getByRole('button', { name: 'How this summary was steered' });
    act(() => button.focus());
    expect(tipText()).toContain('Steered by a visitor');
    act(() => button.blur());
    expect(tipText()).toBe('');
  });

  test('a press pins it open; a second press, a press elsewhere or Escape closes it', () => {
    show(summary({ steer, steer_key: steer }));
    const button = screen.getByRole('button', { name: 'How this summary was steered' });
    const box = button.parentElement!;
    fireEvent.click(button);
    fireEvent.pointerLeave(box, { pointerType: 'mouse' });
    expect(tipText()).toContain(steer);
    fireEvent.click(button);
    expect(tipText()).toBe('');

    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(tipText()).toBe('');

    fireEvent.click(button);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(tipText()).toBe('');
  });

  test('Escape closes it even while the pointer is over it and the focus is on it', () => {
    show(summary({ steer, steer_key: steer }));
    const button = screen.getByRole('button', { name: 'How this summary was steered' });
    fireEvent.pointerEnter(button.parentElement!, { pointerType: 'mouse' });
    act(() => button.focus());
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(tipText()).toBe('');
    expect(document.activeElement).toBe(button);
    // It comes back the next time the pointer arrives.
    fireEvent.pointerLeave(button.parentElement!, { pointerType: 'mouse' });
    fireEvent.pointerEnter(button.parentElement!, { pointerType: 'mouse' });
    expect(tipText()).toContain(steer);
  });
});

describe('Copy', () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  test('puts the summary on the clipboard as plain text and says "Copied" for four seconds', async () => {
    vi.useFakeTimers();
    const li = show(summary());
    const button = screen.getByRole('button', { name: 'Copy' });
    expect(button.getAttribute('aria-describedby')).toBe(li.querySelector('.title a > span')?.id);
    await act(async () => fireEvent.click(button));
    expect(writeText).toHaveBeenCalledWith(
      'Row 1\n\nTakeaway 1.\n\n1. Point 1a.\n2. Point 1b.\n3. Point 1c.\n\nhttps://proof.example/rows/1',
    );
    await act(async () => vi.advanceTimersByTime(0));
    const status = li.querySelector('.copy-say')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('Copied');
    await act(async () => vi.advanceTimersByTime(3999));
    expect(status.textContent).toBe('Copied');
    await act(async () => vi.advanceTimersByTime(1));
    expect(status.textContent).toBe('');
  });

  test('says "Couldn\'t copy" when the clipboard refuses', async () => {
    writeText.mockImplementation(() => Promise.reject(new Error('denied')));
    vi.useFakeTimers();
    const li = show(summary());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy' })));
    await act(async () => vi.advanceTimersByTime(0));
    expect(li.querySelector('.copy-say')?.textContent).toBe("Couldn't copy");
  });
});
