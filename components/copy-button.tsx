'use client';
// Copy (spec 11.3): one summary as plain text. The clipboard is asked only inside the press, and
// a refusal is caught. The status region beside the button says "Copied" for four seconds, or
// "Couldn't copy" until the next try. The button is described by its row's title.
import { useEffect, useRef, useState } from 'react';
import { copyText, type Summary } from '../lib/summaries/summary';

export const COPIED_FOR_MS = 4000;

export function CopyButton({ summary }: { summary: Summary }) {
  const [said, setSaid] = useState<'' | 'ok' | 'bad'>('');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const done = (ok: boolean) => {
    timers.current.forEach(clearTimeout);
    // Emptied first and filled in the next task, so a second "Copied" in a row is said again.
    setSaid('');
    timers.current = [
      setTimeout(() => setSaid(ok ? 'ok' : 'bad')),
      ...(ok ? [setTimeout(() => setSaid(''), COPIED_FOR_MS)] : []),
    ];
  };

  const copy = () => {
    try {
      navigator.clipboard.writeText(copyText(summary)).then(
        () => done(true),
        () => done(false),
      );
    } catch {
      done(false);
    }
  };

  return (
    <>
      <span className="copy-say" role="status" dir="ltr" data-bad={said === 'bad' ? '' : undefined}>
        {said === 'ok' ? 'Copied' : said === 'bad' ? "Couldn't copy" : ''}
      </span>
      <button
        type="button"
        className="copy-btn"
        dir="ltr"
        aria-describedby={`t-${summary.id}`}
        onClick={copy}
      >
        Copy
      </button>
    </>
  );
}
