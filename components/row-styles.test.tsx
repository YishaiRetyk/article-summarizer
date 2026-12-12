// @vitest-environment jsdom
// What the stylesheet does to a row, read through jsdom's computed style with app/globals.css in
// the page. jsdom does no layout, so these tests assert the rules a browser needs; the proof shows
// the result at 320 px.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { createAnswerStore } from '../lib/follow-up/answers';
import { parseSummary, type Summary } from '../lib/summaries/summary';
import { FollowUpProvider } from './ask-column';
import { SummaryRow } from './summary-row';
import { rawRow } from './test-rows';

beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = readFileSync('app/globals.css', 'utf8');
  document.head.append(style);
});
afterEach(cleanup);

const WORD = 'abcdefghij'.repeat(20); // 200 letters, no break opportunity
const STEER = 'W'.repeat(120);

function show(extra: Record<string, unknown>): HTMLElement {
  const s = parseSummary(rawRow(1, extra)) as Summary;
  render(
    <ol className="list">
      <SummaryRow summary={s} />
    </ol>,
  );
  return document.getElementById(`s-${s.id}`)!;
}

describe('a long unbroken word wraps inside its card (review F4)', () => {
  test('title, takeaway, key points, host and steer may break anywhere', () => {
    const li = show({
      title: WORD,
      takeaway: WORD,
      key_points: [WORD, 'Two.', 'Three.'],
      steer: STEER,
      steer_key: STEER.toLowerCase(),
    });
    fireEvent.click(screen.getByRole('button', { name: 'How this summary was steered' }));
    const where = {
      title: li.querySelector('.title a')!,
      takeaway: li.querySelector('.takeaway')!,
      'key point': li.querySelector('.points li')!,
      host: li.querySelector('.host')!,
      steer: li.querySelector('.info-v')!,
    };
    for (const [name, el] of Object.entries(where)) {
      expect(getComputedStyle(el).overflowWrap, name).toBe('anywhere');
    }
  });

  test('no grid item or track in the row can grow past the card', () => {
    const li = show({ takeaway: WORD });
    for (const selector of ['.dossier-bar', '.dossier-core', '.points', '.points li']) {
      expect(getComputedStyle(li.querySelector(selector)!).minWidth, selector).toBe('0px');
    }
  });
});

describe('the steer popup is never cut by its card (review F5)', () => {
  test('the card does not clip what overflows it', () => {
    const li = show({ steer: STEER, steer_key: STEER.toLowerCase() });
    expect(getComputedStyle(li).overflow).not.toBe('hidden');
    expect(getComputedStyle(li).overflow).not.toBe('clip');
  });

  test('the popup sits above the rows that follow', () => {
    const li = show({ steer: STEER, steer_key: STEER.toLowerCase() });
    fireEvent.click(screen.getByRole('button', { name: 'How this summary was steered' }));
    const tip = li.querySelector('.info-tip')!;
    expect(getComputedStyle(tip).position).toBe('absolute');
    expect(Number(getComputedStyle(tip).zIndex)).toBeGreaterThan(0);
  });
});

describe('Criterion 6: a long answer grows its row and never scrolls in a box', () => {
  test('nothing from the row down to the answer limits its height or scrolls', () => {
    const s = parseSummary(rawRow(1)) as Summary;
    const answers = createAnswerStore();
    // The longest answer the route lets through: 400 characters.
    answers.set(s.id, {
      s: 'answered',
      question: 'What happened?',
      language: 'en',
      text: `${'A long answer from the article. '.repeat(12)}End.`.slice(0, 400),
    });
    render(
      <FollowUpProvider answers={answers} ask={async () => ({ kind: 'offline' })}>
        <ol className="list">
          <SummaryRow summary={s} />
        </ol>
      </FollowUpProvider>,
    );
    const li = document.getElementById(`s-${s.id}`)!;
    const chain = [
      li,
      li.querySelector('.ask')!,
      li.querySelector('.ask-out')!,
      li.querySelector('.ask-a')!,
    ];
    for (const el of chain) {
      const style = getComputedStyle(el);
      expect(['visible', ''], el.className).toContain(style.overflow);
      expect(['visible', ''], el.className).toContain(style.overflowY);
      expect(['none', ''], el.className).toContain(style.maxHeight);
      expect(['auto', ''], el.className).toContain(style.height);
    }
    // The row's last track is the flexible one, so the column's height sets the row's.
    expect(getComputedStyle(li).gridTemplateRows).toBe('auto auto 1fr');
    expect(getComputedStyle(li.querySelector('.ask-a')!).overflowWrap).toBe('anywhere');
  });

  test("below 65em (jsdom's window is 1024 px wide) the column stacks under the row", () => {
    expect(window.innerWidth).toBeLessThan(1040);
    const li = show({});
    expect(getComputedStyle(li).gridTemplateColumns).toBe('minmax(0px, 1fr) auto');
    expect(getComputedStyle(li.querySelector('.ask')!).gridArea).toBe('4 / 1 / auto / -1');
  });
});

describe('forced colours (review round 2, F6; spec 11.7)', () => {
  // On focus every control keeps a visible ring drawn as a shadow, and also has a transparent
  // 2px outline: forced-colours mode drops the shadow and paints the outline in a system colour.
  const focusStyle = (el: HTMLElement) => {
    el.focus();
    const cs = getComputedStyle(el);
    return {
      outline: `${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}`,
      visible: cs.boxShadow !== '' && cs.boxShadow !== 'none',
    };
  };

  test('the title link, Copy, the info button, "Show older" and "Try again"', () => {
    const li = show({ steer: STEER, steer_key: STEER.toLowerCase() });
    // The list's two buttons, with the markup and classes SummaryList gives them.
    render(
      <>
        <div className="blank" data-shown="">
          <div role="status" tabIndex={-1} />
          <button className="ghost" type="button" aria-disabled="false">
            Try again
          </button>
        </div>
        <div className="older">
          <button className="ghost" type="button" aria-disabled="false">
            Show older
          </button>
        </div>
      </>,
    );
    const controls: [string, HTMLElement][] = [
      ['title link', li.querySelector<HTMLElement>('.title a')!],
      ['Copy', screen.getByRole('button', { name: 'Copy' })],
      ['info button', screen.getByRole('button', { name: 'How this summary was steered' })],
      ['Try again', screen.getByRole('button', { name: 'Try again' })],
      ['Show older', screen.getByRole('button', { name: 'Show older' })],
    ];
    for (const [name, el] of controls) {
      expect(focusStyle(el), name).toEqual({
        outline: '2px solid rgba(0, 0, 0, 0)',
        visible: true,
      });
    }
  });

  test('the controls draw their edge with a real border, not a shadow', () => {
    show({});
    render(
      <button className="ghost" type="button">
        Show older
      </button>,
    );
    for (const name of ['Copy', 'Show older']) {
      const cs = getComputedStyle(screen.getByRole('button', { name }));
      expect(cs.borderTopStyle, name).toBe('solid');
      expect(cs.borderTopWidth, name).toBe('1px');
    }
  });
});

describe("the empty state keeps the prototype's two type sizes", () => {
  test('"Paste a link to add the first." is the smaller sans line, not the serif sentence', () => {
    render(
      <div className="blank" data-shown="">
        <div role="status" tabIndex={-1}>
          <p>No summaries yet.</p>
          <p className="sub">Paste a link to add the first.</p>
        </div>
      </div>,
    );
    const first = getComputedStyle(screen.getByText('No summaries yet.'));
    const sub = getComputedStyle(screen.getByText('Paste a link to add the first.'));
    expect(first.fontSize).toBe('20px'); // 1.25rem
    expect(sub.fontSize).toBe('15px'); // 0.9375rem
    expect(sub.color).not.toBe(first.color);
  });
});
