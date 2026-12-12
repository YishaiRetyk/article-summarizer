'use client';
// A steered row's info control (spec 11.3): a circled "i" after the title, a real button named
// "How this summary was steered". Its text shows while the pointer is over the "i" or the text,
// while the "i" has keyboard focus, and after a press, which pins it until the next press, a
// press anywhere else, or Escape. Escape closes it wherever the pointer and the focus are; it
// comes back the next time the pointer or the focus arrives. It never closes on a timer.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

type Tip = { pin: boolean; over: boolean; key: boolean; off: boolean };
const SHUT: Tip = { pin: false, over: false, key: false, off: false };
const isOpen = (t: Tip) => !t.off && (t.pin || t.over || t.key);

export function InfoControl({ id, steer }: { id: string; steer: string }) {
  const [tip, setTip] = useState<Tip>(SHUT);
  const box = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const open = isOpen(tip);

  // Under the "i", from its start edge, pushed back inside the title's box where it would stick
  // out, so the row's rounded clip never cuts it.
  const place = useCallback(() => {
    const head = box.current?.parentElement;
    const btn = box.current?.querySelector('button');
    const el = text.current;
    if (!head || !btn || !el) return;
    const h = head.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    const w = el.offsetWidth;
    const rtl = getComputedStyle(head).direction === 'rtl';
    const x = rtl ? b.right - h.left + 8 - w : b.left - h.left - 8;
    el.style.left = `${Math.max(0, Math.min(x, h.width - w))}px`;
    el.style.top = `${b.bottom - h.top + 6}px`;
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  // Only an open control listens to the whole page.
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node))
        setTip((t) => (t.pin ? { ...t, pin: false } : t));
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTip((t) => ({ ...t, pin: false, off: true }));
    };
    addEventListener('pointerdown', down);
    addEventListener('keydown', key);
    addEventListener('resize', place);
    return () => {
      removeEventListener('pointerdown', down);
      removeEventListener('keydown', key);
      removeEventListener('resize', place);
    };
  }, [open, place]);

  return (
    <span
      className="info"
      lang="en"
      ref={box}
      // A finger has no hover; its tap arrives as a click.
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') setTip((t) => ({ ...t, over: true, off: false }));
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'touch') setTip((t) => ({ ...t, over: false }));
      }}
    >
      {/* The word joiner and the nowrap keep the "i" on the line of the title's last word. */}
      {'⁠'}
      <button
        type="button"
        className="info-btn"
        aria-expanded={open}
        aria-controls={`i-${id}`}
        aria-label="How this summary was steered"
        // Only focus that arrives from the keyboard opens it; a click's focus is left to the click.
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) {
            setTip((t) => ({ ...t, key: true, off: false }));
          }
        }}
        onBlur={() => setTip((t) => ({ ...t, key: false }))}
        // A press on text that is only passing (hover or focus) pins it; a press on pinned text closes it.
        onClick={() =>
          setTip((t) =>
            isOpen(t) && t.pin ? { ...t, pin: false, off: true } : { ...t, pin: true, off: false },
          )
        }
      >
        <span aria-hidden="true">i</span>
      </button>
      {/* A status region, always in the page and filled only while open: filling it announces it. */}
      <span className="info-tip" id={`i-${id}`} role="status" ref={text}>
        {open && (
          <>
            <span className="info-k">
              <span lang="en" dir="ltr">
                Steered by a visitor
              </span>
              <span className="vh">:</span>
            </span>{' '}
            {/* The steer is a visitor's text: plain text, its own direction, language unknown. */}
            <span className="info-v">
              <bdi dir="auto" lang="">
                {steer}
              </bdi>
            </span>
          </>
        )}
      </span>
    </span>
  );
}
