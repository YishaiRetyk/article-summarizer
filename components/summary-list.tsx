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
// What each first-page read does (the rows held are always an unbroken run of the table from its
// newest row down; see mergeFirstPage):
// - The page reaches down to a row held: it is merged, and the end of the list stays as the first
//   load or paging left it.
// - A full page that reaches no row held: there is a gap (rows saved during a cut). The page
//   replaces the rows held, keeping rows newer than all of it, "Show older" is offered and pages
//   on from the page's last row, and an answer to "Show older" still on its way is dropped.
// - A page shorter than a full page is the whole table: the end of the list, unless "Show older"
//   is waiting, which then decides.
// - The first page decides the end of the list from its own length.
// A read that fails before any first page makes the list unavailable; a failure that a newer
// read has overtaken changes nothing.
//
// The focus: "Show older" and "Try again" hand it to the first row that arrives when they were
// pressed, by pointer or keyboard, and when the rows arrive the focus is still on the button or
// on nothing (a pointer press leaves it on the body in some browsers). A visitor who has moved the
// focus meanwhile keeps it where they put it.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { PAGE_SIZE, type ListenStatus, type SummarySource } from '../lib/summaries/source';
import { markOf, NO_MARKS, type MarkStore } from '../lib/summaries/marks';
import type { SummaryStore } from '../lib/summaries/store';
import type { Summary } from '../lib/summaries/summary';
import { SummaryRow } from './summary-row';

const NONE: Summary[] = [];
const noMarks = () => NO_MARKS;
const noSubscription = () => () => {};
const titleLink = (id: string) =>
  document.getElementById(`s-${id}`)?.querySelector<HTMLElement>('.title a') ?? null;

/** True when the focus is on this control or on nothing at all. */
const focusIsFreeOr = (control: HTMLElement | null) => {
  const active = document.activeElement;
  return active === null || active === document.body || (control !== null && active === control);
};

export function SummaryList({
  source,
  store,
  marks: markStore,
}: {
  source: SummarySource;
  store: SummaryStore;
  /** What submissions mark (issue #5). Without it, no row is marked. */
  marks?: MarkStore;
}) {
  const rows = useSyncExternalStore(store.subscribe, store.getSnapshot, () => NONE);
  const marks = useSyncExternalStore(
    markStore?.subscribe ?? noSubscription,
    markStore?.getSnapshot ?? noMarks,
    noMarks,
  );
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
  // Counts the times a gap replaced the rows held, so an answer to an older "Show older" is
  // recognised and dropped.
  const replaced = useRef(0);
  const retryPressed = useRef(false);

  useEffect(() => {
    let live = true;
    let reads = 0;
    const readFirstPage = async () => {
      const mine = ++reads;
      try {
        const raws = await source.readPage();
        if (!live) return;
        // "Try again" hands the focus on: to the first row of the list as it is rendered, which
        // may hold rows Realtime delivered during the read, or, with no row at all, to the
        // sentence. It does so after a press when the focus is still free, and also when Realtime's
        // own rejoin recovers the list while the button has the focus.
        const button = retryButton.current;
        if (
          button !== null &&
          (document.activeElement === button || (retryPressed.current && focusIsFreeOr(button)))
        ) {
          focusNext.current = () =>
            list.current?.querySelector<HTMLElement>(':scope > li .title a') ?? said.current;
        }
        retryPressed.current = false;
        const full = raws.length >= PAGE_SIZE;
        const { gap } = store.mergeFirstPage(raws, full);
        if (gap) {
          replaced.current += 1;
          setOlder('more');
        } else if (!full) {
          setOlder((now) => (now === 'busy' ? now : 'end'));
        } else if (!ready.current) {
          setOlder((now) => (now === 'busy' ? now : 'more'));
        }
        ready.current = true;
        setPhase('ready');
        setRetrying(false);
      } catch {
        if (!live || mine !== reads) return;
        retryPressed.current = false;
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
    retryPressed.current = true;
    setRetrying(true);
    setJoin((n) => n + 1);
  };

  const showOlder = useCallback(async () => {
    if (older !== 'more') return;
    const last = rows.at(-1);
    if (!last) return;
    setOlder('busy');
    const asOf = replaced.current;
    try {
      const raws = await source.readPage({ created_at: last.created_at, id: last.id });
      // A gap replaced the rows meanwhile: this answer lies below a cursor the list no longer
      // ends at. It is dropped; "Show older" is offered again from the new last row.
      if (replaced.current !== asOf) return;
      const held = new Set(store.getSnapshot().map((s) => s.id));
      const free = focusIsFreeOr(olderButton.current);
      const arrived = store.upsert(raws).find((s) => !held.has(s.id));
      if (free) {
        focusNext.current = arrived ? () => titleLink(arrived.id) : () => endNote.current;
      }
      setOlder(raws.length < PAGE_SIZE ? 'end' : 'more');
    } catch {
      if (replaced.current === asOf) setOlder('more');
    }
  }, [older, rows, source, store]);

  // Rows show only once a first page has loaded. A row that Realtime delivers before then is kept
  // in the store and merged when the first page arrives, and never takes the place of the
  // loading or unavailable state, nor of "Try again".
  // A pinned row (issue #5: a hit older than every loaded row) is shown at the top for the visit.
  // It is held by the marks, not by the store, so the store's rows stay one unbroken run of the
  // table; when "Show older" reaches its place it is not shown there a second time.
  const shown =
    phase !== 'ready'
      ? NONE
      : marks.pinned.length === 0
        ? rows
        : [...marks.pinned, ...rows.filter((s) => !marks.pinned.some((p) => p.id === s.id))];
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
          <SummaryRow key={s.id} summary={s} mark={markOf(marks, s.id)} />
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
