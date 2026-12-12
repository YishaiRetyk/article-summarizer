'use client';
// The live list (spec 9.6, 11.5, 11.6). It subscribes to INSERT on summaries first, and on every
// SUBSCRIBED (the first join, and each rejoin after a cut) reads the first page. "Show older"
// pages below the (created_at, id) cursor. Every row, from any of these, goes through the store's
// one parser and one upsert by id; rows are keyed by id and memoized, so a row that stays is
// never rebuilt.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { PAGE_SIZE, type ListenStatus, type SummarySource } from '../lib/summaries/source';
import type { SummaryStore } from '../lib/summaries/store';
import type { Summary } from '../lib/summaries/summary';
import { SummaryRow } from './summary-row';

const NONE: Summary[] = [];
const titleLink = (id: string) =>
  document.getElementById(`s-${id}`)?.querySelector<HTMLElement>('.title a') ?? null;

export function SummaryList({ source, store }: { source: SummarySource; store: SummaryStore }) {
  const rows = useSyncExternalStore(store.subscribe, store.getSnapshot, () => NONE);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [retrying, setRetrying] = useState(false);
  const [older, setOlder] = useState<'more' | 'busy' | 'end'>('more');
  const [join, setJoin] = useState(0);
  const ready = useRef(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const olderButton = useRef<HTMLButtonElement>(null);
  const endNote = useRef<HTMLParagraphElement>(null);
  // Where the focus goes once the rows that were waited for are on the page.
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);

  useEffect(() => {
    let live = true;
    const readFirstPage = async () => {
      try {
        const raws = await source.readPage();
        if (!live) return;
        // "Try again" hands the focus to the first row that arrives, if it had the focus.
        const hadFocus = !!retryButton.current && document.activeElement === retryButton.current;
        const parsed = store.upsert(raws);
        if (hadFocus && parsed[0]) focusNext.current = () => titleLink(parsed[0].id);
        if (!ready.current) setOlder(raws.length < PAGE_SIZE ? 'end' : 'more');
        ready.current = true;
        setPhase('ready');
        setRetrying(false);
      } catch {
        if (!live) return;
        setRetrying(false);
        // A refetch that fails after a first load leaves the list as it is.
        if (!ready.current) setPhase('unavailable');
      }
    };
    const onStatus = (status: ListenStatus) => {
      if (!live) return;
      if (status === 'SUBSCRIBED') void readFirstPage();
      else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !ready.current) {
        setRetrying(false);
        setPhase('unavailable');
      }
    };
    let stop = () => {};
    try {
      stop = source.listen((raw) => store.upsert([raw]), onStatus);
    } catch {
      // No client (the public values missing): the same as a subscription that failed.
      queueMicrotask(() => onStatus('CHANNEL_ERROR'));
    }
    return () => {
      live = false;
      stop();
    };
  }, [source, store, join]);

  useLayoutEffect(() => {
    const target = focusNext.current?.();
    if (target) {
      focusNext.current = null;
      target.focus();
    }
  });

  // While waiting, a button is aria-disabled, never disabled: it keeps the focus, and a second
  // press does nothing.
  const tryAgain = () => {
    if (retrying) return;
    setRetrying(true);
    setJoin((n) => n + 1);
  };

  const showOlder = useCallback(async () => {
    if (older !== 'more') return;
    const last = rows.at(-1);
    if (!last) return;
    setOlder('busy');
    try {
      const raws = await source.readPage({ created_at: last.created_at, id: last.id });
      const held = new Set(store.getSnapshot().map((s) => s.id));
      const hadFocus = document.activeElement === olderButton.current;
      const arrived = store.upsert(raws).find((s) => !held.has(s.id));
      if (hadFocus) {
        focusNext.current = arrived ? () => titleLink(arrived.id) : () => endNote.current;
      }
      setOlder(raws.length < PAGE_SIZE ? 'end' : 'more');
    } catch {
      setOlder('more');
    }
  }, [older, rows, source, store]);

  const blank =
    rows.length > 0 ? null : phase === 'loading' ? (
      <p>Loading summaries…</p>
    ) : phase === 'unavailable' ? (
      <>
        <p>
          {retrying
            ? 'Loading summaries…'
            : 'The list is unavailable right now. Try again shortly.'}
        </p>
        <button
          ref={retryButton}
          className="ghost"
          type="button"
          aria-disabled={retrying}
          onClick={tryAgain}
        >
          Try again
        </button>
      </>
    ) : (
      <>
        <p>No summaries yet.</p>
        <p className="sub">Paste a link to add the first.</p>
      </>
    );

  return (
    <>
      <div className="blank">{blank}</div>
      <ol className="list">
        {rows.map((s) => (
          <SummaryRow key={s.id} summary={s} />
        ))}
      </ol>
      <div className="older">
        {phase === 'ready' && rows.length > 0 ? (
          older === 'end' ? (
            <p ref={endNote} tabIndex={-1}>
              No older summaries.
            </p>
          ) : (
            <button
              ref={olderButton}
              className="ghost"
              type="button"
              aria-disabled={older === 'busy'}
              onClick={showOlder}
            >
              Show older
            </button>
          )
        ) : null}
      </div>
    </>
  );
}
