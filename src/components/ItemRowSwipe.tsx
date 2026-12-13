"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  ROW_REVEAL_WIDTH,
  clampOffset,
  resolveRowSwipe,
  settleOffset,
} from "@/lib/client/row-swipe";

interface ItemRowSwipeProps {
  /** The row is settled open, showing its action rail. */
  open: boolean;
  /**
   * Extra classes for the sliding surface. The row's read / disliked dimming
   * lives here rather than on `<article>`, so a dimmed row still shows its
   * action rail at full strength.
   */
  className?: string;
  /** Called when the gesture settles open or closed. */
  onOpenChange: (open: boolean) => void;
  /** Buttons revealed on the right: three 56px cells. */
  rail: ReactNode;
  children: ReactNode;
}

/**
 * Swipe-to-reveal for a list row, phone only.
 *
 * A phone has no hover and no room for four 44px buttons beside the title, so
 * a row behaves like a mail list: drag it left and the trailing actions slide
 * out from the edge. This is an accelerator, not the only path — the `⋯` menu
 * stays, because a gesture-only action fails WCAG 2.5.1 (single-pointer
 * alternative) and is invisible to anyone who does not try it.
 *
 * Geometry lives in `lib/client/row-swipe.ts`; this component only wires it to
 * touch events. From `sm` up the rail is hidden and the surface is never
 * transformed, so the desktop layout is untouched.
 */
export function ItemRowSwipe({ open, className = "", onOpenChange, rail, children }: ItemRowSwipeProps) {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  /**
   * While the finger is down the row follows it exactly: a transition here
   * would make it lag ~200ms behind and feel rubbery.
   */
  const [dragging, setDragging] = useState(false);
  const trackRef = useRef<{ startX: number; startY: number; moved: boolean } | null>(null);
  // Set when a drag ended, so the click the browser synthesises afterwards does
  // not open the article the user was only swiping. Reset shortly after: only
  // that one synthetic click should be swallowed, not the next real tap.
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
  }, []);

  const offset = dragOffset ?? (open ? -ROW_REVEAL_WIDTH : 0);

  const readGesture = (clientX: number, clientY: number) => {
    const track = trackRef.current;
    if (!track) return null;
    return resolveRowSwipe({
      startX: track.startX,
      startY: track.startY,
      x: clientX,
      y: clientY,
      offset,
      open,
    });
  };

  const onTouchStart = (event: React.TouchEvent) => {
    const touch = event.touches[0];
    if (!touch) return;
    suppressClickRef.current = false;
    trackRef.current = { startX: touch.clientX, startY: touch.clientY, moved: false };
  };

  const onTouchMove = (event: React.TouchEvent) => {
    const touch = event.touches[0];
    const track = trackRef.current;
    if (!track || !touch) return;

    const state = readGesture(touch.clientX, touch.clientY);
    if (!state || !state.horizontal) return;

    track.moved = true;
    setDragging(true);
    setDragOffset(clampOffset(state.offset));
  };

  const onTouchEnd = (event: React.TouchEvent) => {
    const track = trackRef.current;
    const touch = event.changedTouches[0];
    // Read the gesture before dropping the track: `readGesture` needs the
    // start position, and clearing the ref first made every release settle
    // back to closed.
    const state = touch ? readGesture(touch.clientX, touch.clientY) : null;
    trackRef.current = null;

    setDragging(false);
    setDragOffset(null);

    if (!track?.moved) return;
    // Browsers synthesise a click ~0–300ms after a touch release; swallow only
    // that one.
    suppressClickRef.current = true;
    if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
    suppressTimerRef.current = setTimeout(() => {
      suppressClickRef.current = false;
    }, 350);

    const settled = settleOffset(state?.offset ?? offset, state?.settle ?? null);
    onOpenChange(settled !== 0);
  };

  // An open row swallows the next tap: it closes the rail instead of following
  // the title link. The same guard catches the click a drag would otherwise
  // synthesise.
  const onClickCapture = (event: React.MouseEvent) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!open) return;
    event.preventDefault();
    event.stopPropagation();
    onOpenChange(false);
  };

  // A CSS variable rather than an inline `transform`: an inline style would
  // beat `sm:translate-x-0`, and a row left open on a phone that then rotates
  // into the desktop layout must not stay shifted.
  const style = { "--row-offset": `${offset}px` } as CSSProperties;

  return (
    <>
      <div
        data-row-swipe-rail
        // Closed rail is off screen and inert: not focusable, not announced,
        // and the `⋯` menu carries the same actions for keyboard and AT.
        aria-hidden={!open}
        inert={!open}
        className="absolute inset-y-0 right-0 z-0 flex sm:hidden"
      >
        {rail}
      </div>
      <div
        data-row-swipe-surface
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onClickCapture={onClickCapture}
        style={style}
        className={`relative z-10 touch-pan-y bg-theme-background translate-x-[var(--row-offset)] ease-out motion-reduce:transition-none sm:touch-auto sm:translate-x-0 sm:bg-transparent ${
          dragging ? "transition-none" : "transition-transform duration-200"
        } ${className}`}
      >
        {children}
      </div>
    </>
  );
}
