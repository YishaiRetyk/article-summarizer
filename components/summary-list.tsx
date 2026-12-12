'use client';
// The live list (spec 9.6, 11.5, 11.6). It subscribes to INSERT on summaries first, and on every
// SUBSCRIBED (the first join, and each rejoin after a cut) reads the first page. "Show older"
// pages below the (created_at, id) cursor. Every row, from any of these, goes through the store's
// one parser and one upsert by id; rows are keyed by id and memoized, so a row that stays is
// never rebuilt.
//
// What each subscription status does:
// - SUBSCRIBED, in any phase: read the first page.
// - CLOSED, CHANNEL_ERROR or TIMED_OUT before a first page has loaded (also during a retry): read
//   the first page anyway. Reading needs no Realtime, so when the read works the list shows, and
//   live rows arrive again after a later SUBSCRIBED, which reads the first page once more. When the
//   read fails too, the list is unavailable and "Try again" can be pressed. So the page never
//   waits on a subscription that will not come.
// - The same statuses after a first page: nothing; the list stays as it is, and Realtime's own
//   rejoin brings a SUBSCRIBED.
// What each first-page read does: its rows are merged; when it works the list is ready, and the end
// of the list is decided again from it (a full page may have older rows below it, for example
// rows saved during a cut, so "Show older" is offered; a shorter page is the whole table), unless
// "Show older" is waiting, which then decides; when it fails before any first page, the list is
// unavailable, and a failure that a newer read has overtaken changes nothing.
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
  const list = useRef<HTMLOListElement>(null);
  const said = useRef<HTMLDivElement>(null);
  // Where the focus goes once the rows that were waited for are on the page.
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);

  useEffect(() => {
    let live = true;
    let reads = 0;
    const readFirstPage = async () => {
      const mine = ++reads;
      try {
        const raws = await source.readPage();
        if (!live) return;
        // "Try again" hands the focus on if it had it: to the first row of the list as it is
        // rendered, which may hold rows Realtime delivered during the read, or, with no row at
        // all, to the sentence. This holds too when Realtime's own rejoin recovers the list.
        if (retryButton.current && document.activeElement === retryButton.current) {
          focusNext.current = () =>
            list.current?.querySelector<HTMLElement>(':scope > li .title a') ?? said.current;
        }
        store.upsert(raws);
        setOlder((now) => (now === 'busy' ? now : raws.length < PAGE_SIZE ? 'end' : 'more'));
        ready.current = true;
        setPhase('ready');
        setRetrying(false);
      } catch {
        if (!live || mine !== reads) return;
        setRetrying(false);
        // A refetch that fails after a first load leaves the list as it is.
        if (!ready.current) setPhase('unavailable');
      }
    };
    const onStatus = (status: ListenStatus) => {
      if (!live) return;
      if (status === 'SUBSCRIBED' || !ready.current) void readFirstPage();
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

  // Rows show only once a first page has loaded. A row that Realtime delivers before then is kept
  // in the store and merged when the first page arrives, and never takes the place of the
  // loading or unavailable state, nor of "Try again".
  const shown = phase === 'ready' ? rows : NONE;
  const sentence =
    shown.length > 0 ? null : phase === 'loading' || retrying ? (
      <p>Loading summaries…</p>
    ) : phase === 'unavailable' ? (
      <p>The list is unavailable right now. Try again shortly.</p>
    ) : (
      <>
        <p>No summaries yet.</p>
        <p className="sub">Paste a link to add the first.</p>
      </>
    );

  return (
    <>
      {/* The list's state is said in a status region that is always in the page (spec 11.7), so a
          change is announced; it holds the sentence only, and "Try again" sits outside it. */}
      <div className="blank" data-shown={sentence || phase === 'unavailable' ? '' : undefined}>
        <div role="status" ref={said} tabIndex={-1}>
          {sentence}
        </div>
        {phase === 'unavailable' && (
          <button
            ref={retryButton}
            className="ghost"
            type="button"
            aria-disabled={retrying}
            onClick={tryAgain}
          >
            Try again
          </button>
        )}
      </div>
      <ol className="list" ref={list}>
        {shown.map((s) => (
          <SummaryRow key={s.id} summary={s} />
        ))}
      </ol>
      <div className="older">
        {shown.length > 0 ? (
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
