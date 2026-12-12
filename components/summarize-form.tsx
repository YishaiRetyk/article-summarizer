'use client';
// The form (spec 11.2, 11.5, 11.6, 11.7), as the prototype's without the steer field (issue #6):
// the link field with "Try an example", Summarize, and the notice. A refusal about the link shows
// under the field; everything else about a submission shows on the status plate above the list.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { pageMarks, type MarkStore } from '../lib/summaries/marks';
import { placeSubmitted } from '../lib/summaries/place';
import { EMPTY_PLATE, pagePlate, type PlateStore } from '../lib/summaries/plate';
import { pageSummaries, type SummaryStore } from '../lib/summaries/store';
import {
  EXAMPLE_URL,
  GIVE_UP_AFTER_MS,
  SENTENCES,
  shortLink,
  SLOW_AFTER_MS,
  submitSummary,
  withScheme,
} from '../lib/summarize/submit';

type Props = {
  store?: SummaryStore;
  marks?: MarkStore;
  plate?: PlateStore;
  submit?: typeof submitSummary;
};

export function SummarizeForm({
  store = pageSummaries,
  marks = pageMarks,
  plate = pagePlate,
  submit = submitSummary,
}: Props) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [said, setSaid] = useState('');
  const busyNow = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const request = useRef<AbortController | null>(null);

  // Leaving the page stops the timers and the request.
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      request.current?.abort();
    },
    [],
  );

  const refuseField = (message: string) => {
    setFieldError(message);
    plate.set(EMPTY_PLATE);
    field.current?.focus();
  };

  // "Try an example" fills the field, submits nothing, and hands the focus to Summarize. While a
  // submission is waiting it does nothing.
  const tryExample = () => {
    if (busyNow.current) return;
    setLink(EXAMPLE_URL);
    setFieldError('');
    setSaid(`Example link added: ${shortLink(EXAMPLE_URL)}`);
    button.current?.focus();
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // While waiting, the button is aria-disabled, keeps the focus, and a second press does nothing.
    if (busyNow.current) return;
    setSaid('');
    if (link.trim() === '') return refuseField(SENTENCES.empty);

    // A link without a scheme gets https:// in front, and the field shows what was sent.
    const url = withScheme(link);
    setLink(url);
    setFieldError('');
    busyNow.current = true;
    setBusy(true);
    plate.set({ tone: 'busy', message: SENTENCES.waiting, url });

    const controller = new AbortController();
    request.current = controller;
    timers.current = [
      setTimeout(() => plate.set({ tone: 'busy', message: SENTENCES.slow, url }), SLOW_AFTER_MS),
      // The page gives up at 60 s. The client never retries on its own.
      setTimeout(() => controller.abort(), GIVE_UP_AFTER_MS),
    ];
    const outcome = await submit(url, controller.signal);
    timers.current.forEach(clearTimeout);
    timers.current = [];
    request.current = null;
    busyNow.current = false;
    setBusy(false);

    if (outcome.kind === 'success') {
      const mark = placeSubmitted(outcome.summary, outcome.created, store, marks);
      if (mark === null) {
        plate.set({ tone: 'fail', message: 'Something went wrong. Try again.', url });
        return;
      }
      const message =
        mark === 'new'
          ? SENTENCES.created
          : mark === 'pin'
            ? SENTENCES.savedEarlier
            : SENTENCES.hit;
      plate.set({ tone: 'ok', message, url });
      if (mark === 'hit') {
        const id = (outcome.summary as { id: string }).id;
        requestAnimationFrame(() => {
          const row = document.getElementById(`s-${id}`);
          const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          row?.scrollIntoView?.({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
        });
      }
      return;
    }
    // After any failure the link stays in its field.
    if (outcome.kind === 'failure' && outcome.field) return refuseField(outcome.message);
    const message =
      outcome.kind === 'failure'
        ? outcome.message
        : outcome.kind === 'aborted'
          ? SENTENCES.gaveUp
          : SENTENCES.offline;
    plate.set({ tone: 'fail', message, url });
  };

  return (
    <div className="well">
      {/* novalidate, and nothing required: the page says its own sentence, not the browser's bubble. */}
      <form className="well-form" noValidate onSubmit={onSubmit}>
        <div className="fld">
          <div className="lbl">
            <label htmlFor="url">Paste an article link</label>
            <button type="button" className="quiet" aria-disabled={busy} onClick={tryExample}>
              Try an example
            </button>
          </div>
          <input
            ref={field}
            id="url"
            name="url"
            type="text"
            inputMode="url"
            enterKeyHint="go"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://"
            value={link}
            readOnly={busy}
            onChange={(e) => setLink(e.target.value)}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby="url-err notice status"
          />
          <div className="under">
            <p id="url-err" className="err" aria-live="polite">
              {fieldError}
            </p>
            {/* What a screen reader hears after "Try an example", since the focus goes to Summarize. */}
            <p className="vh" role="status">
              {said}
            </p>
          </div>
        </div>
        <button ref={button} type="submit" className="go" aria-disabled={busy}>
          {busy ? 'Summarizing…' : 'Summarize'}
        </button>
      </form>
      <p id="notice" className="notice">
        Links, steers and summaries become public, and the article&apos;s text is stored. The text,
        your steer and your questions go to Google&apos;s Gemini free tier, which may use them to
        improve its products.
      </p>
    </div>
  );
}
