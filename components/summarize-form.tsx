'use client';
// The form (spec 11.2, 11.5, 11.6, 11.7), as the prototype's: the link field with "Try an
// example", the steer field with its quick picks and its count, Summarize, and the notice. A
// refusal about one field shows under that field; everything else about a submission shows on the
// status plate above the list.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { pageMarks, type MarkStore } from '../lib/summaries/marks';
import { placeSubmitted } from '../lib/summaries/place';
import { EMPTY_PLATE, pagePlate, type PlateStore } from '../lib/summaries/plate';
import { pageRegion, type RegionStore } from '../lib/summaries/region';
import { pageSummaries, type SummaryStore } from '../lib/summaries/store';
import {
  EXAMPLE_URL,
  GIVE_UP_AFTER_MS,
  QUICK_PICKS,
  SENTENCES,
  shortLink,
  SLOW_AFTER_MS,
  STEER_COUNT_FROM,
  STEER_COUNT_SPOKEN_AFTER_MS,
  steerCharacters,
  withinSteerLimit,
  submitSummary,
  withScheme,
} from '../lib/summarize/submit';
import { MAX_STEER_CHARS } from '../lib/limits';

type Props = {
  store?: SummaryStore;
  marks?: MarkStore;
  plate?: PlateStore;
  /** Set on a regional refusal, which hides the ask fields for the visit (spec 18 item 14). */
  region?: RegionStore;
  submit?: typeof submitSummary;
};

export function SummarizeForm({
  store = pageSummaries,
  marks = pageMarks,
  plate = pagePlate,
  region = pageRegion,
  submit = submitSummary,
}: Props) {
  const [link, setLink] = useState('');
  const [steer, setSteer] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [steerError, setSteerError] = useState('');
  const [said, setSaid] = useState('');
  const [countSaid, setCountSaid] = useState('');
  const busyNow = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const steerField = useRef<HTMLInputElement>(null);
  const countTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const request = useRef<AbortController | null>(null);

  // Leaving the page stops the timers and the request.
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      clearTimeout(countTimer.current);
      request.current?.abort();
    },
    [],
  );

  // A refusal about one field shows under it, marks it invalid and takes the focus to it.
  const refuseField = (message: string) => {
    setFieldError(message);
    setSteerError('');
    plate.set(EMPTY_PLATE);
    field.current?.focus();
  };
  const refuseSteer = (message: string) => {
    setSteerError(message);
    setFieldError('');
    plate.set(EMPTY_PLATE);
    steerField.current?.focus();
  };

  // The steer and its count. On screen the count follows every change; the copy a screen reader
  // hears is a hidden status region, filled one second after the typing stops.
  const changeSteer = (typed: string) => {
    const value = withinSteerLimit(typed, MAX_STEER_CHARS);
    setSteer(value);
    clearTimeout(countTimer.current);
    const n = steerCharacters(value);
    countTimer.current = setTimeout(
      () => setCountSaid(n >= STEER_COUNT_FROM ? `${n} of ${MAX_STEER_CHARS} characters` : ''),
      STEER_COUNT_SPOKEN_AFTER_MS,
    );
  };
  const steerCount = steerCharacters(steer);

  // A quick pick replaces the steer, submits nothing, takes away a refusal shown under the steer
  // field, and puts the focus in it, which is how a screen reader hears the new value. While a
  // submission is waiting it does nothing.
  const pick = (value: string) => {
    if (busyNow.current) return;
    changeSteer(value);
    setSteerError('');
    steerField.current?.focus();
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
    setSteerError('');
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
    const outcome = await submit({ url, steer }, controller.signal);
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
      // After a success the link and the steer fields are emptied (spec 11.5, issue #32): a steer
      // belongs to the link it was sent with. The count returns to its empty state, the plate
      // keeps the link it is about, and the focus stays where it is.
      setLink('');
      setSteer('');
      clearTimeout(countTimer.current);
      setCountSaid('');
      // An ignored steer: the ordinary row is tagged `new` or highlighted like a hit, and the
      // plate says why the steer was not used.
      const message = outcome.steerIgnored
        ? SENTENCES.steerIgnored
        : mark === 'new'
          ? SENTENCES.created
          : mark === 'pin'
            ? SENTENCES.savedEarlier
            : SENTENCES.hit;
      plate.set({ tone: outcome.steerIgnored ? 'fail' : 'ok', message, url });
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
    // After any failure the link and the steer stay in their fields.
    if (outcome.kind === 'failure' && outcome.code === 'region_unavailable') region.refuse();
    if (outcome.kind === 'failure' && outcome.field === 'url') return refuseField(outcome.message);
    if (outcome.kind === 'failure' && outcome.field === 'steer') {
      return refuseSteer(outcome.message);
    }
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
        <div className="fld">
          <div className="lbl">
            <label htmlFor="steer">Steer the summary (optional)</label>
            <span
              className="count"
              aria-hidden="true"
              hidden={steerCount < STEER_COUNT_FROM}
              data-full={steerCount >= MAX_STEER_CHARS ? '' : undefined}
            >
              {steerCount >= STEER_COUNT_FROM ? `${steerCount} / ${MAX_STEER_CHARS}` : ''}
            </span>
          </div>
          <input
            ref={steerField}
            id="steer"
            name="steer"
            type="text"
            dir="auto"
            enterKeyHint="go"
            autoComplete="off"
            value={steer}
            readOnly={busy}
            onChange={(e) => changeSteer(e.target.value)}
            aria-invalid={steerError ? true : undefined}
            aria-describedby="steer-err steer-said notice"
          />
          <div className="under">
            <p id="steer-err" className="err" aria-live="polite">
              {steerError}
            </p>
            {/* The count as a screen reader hears it: a second after the typing stops. */}
            <p id="steer-said" className="vh" role="status">
              {countSaid}
            </p>
            <div className="picks" role="group" aria-label="Quick picks for the steer">
              {QUICK_PICKS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className="pick"
                  aria-disabled={busy}
                  onClick={() => pick(value)}
                >
                  {value}
                </button>
              ))}
            </div>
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
