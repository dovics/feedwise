/**
 * Geometry for the list row's swipe-to-reveal gesture.
 *
 * Same shape as `swipe.ts` (the sidebar drawer's gesture): pure functions, so
 * the thresholds and the "ignore this gesture" rules are testable without
 * synthesising touch sequences, and so scrolling a list with a thumb that
 * drifts sideways never turns into a swipe.
 *
 * The gesture is left-only on purpose:
 * - a right swipe would collide with the sidebar's edge-drag that opens the
 *   drawer, and
 * - the actions it reveals already live on the left of nothing — they are the
 *   row's trailing buttons, so they have to be uncovered from that side.
 */

/** How far the row slides to uncover the action rail (three 56px cells). */
export const ROW_REVEAL_WIDTH = 168;

/** Horizontal distance before a drag counts as intentional. */
export const ROW_SWIPE_THRESHOLD = 48;

/** A drag mostly in this direction is a scroll, not a swipe. */
export const ROW_VERTICAL_RATIO = 1.2;

export type RowSwipeInput = {
  startX: number;
  startY: number;
  /** Latest finger position (or the lift position). */
  x: number;
  y: number;
  /** The row's current offset: 0 closed, negative revealed. */
  offset: number;
  /** Whether the row is open when the gesture starts. */
  open: boolean;
};

export type RowSwipeState = {
  /** Where the row should sit while the finger is down, in px (≤ 0). */
  offset: number;
  /** True once the drag is clearly horizontal; the caller may then block scroll. */
  horizontal: boolean;
  /** What the row should do on lift. */
  settle: "open" | "close" | null;
};

/**
 * Clamp the row offset to the reveal range. Overshoot beyond the rail is
 * rubber-banded rather than allowed: a row dragged 300px leaves a blank
 * gutter that reads as a broken layout.
 */
export function clampOffset(offset: number): number {
  if (offset > 0) return 0;
  if (offset < -ROW_REVEAL_WIDTH) {
    return -ROW_REVEAL_WIDTH - Math.min(24, (-offset - ROW_REVEAL_WIDTH) * 0.3);
  }
  return offset;
}

/**
 * Decide what a drag means at this point in time.
 *
 * - A mostly-vertical gesture is a scroll: keep the row where it was and let
 *   the browser handle it.
 * - A left drag past `ROW_SWIPE_THRESHOLD` from the closed state opens the row.
 * - A right drag past half the reveal from the open state closes it.
 * - A tap (no meaningful movement) leaves the state alone; the caller maps a
 *   tap on an open row to "close" itself, because that is a click, not a drag.
 */
export function resolveRowSwipe({ startX, startY, x, y, offset, open }: RowSwipeInput): RowSwipeState {
  const dx = x - startX;
  const dy = y - startY;

  // Vertical wins whenever the gesture is closer to vertical than horizontal.
  if (Math.abs(dy) > Math.abs(dx) * ROW_VERTICAL_RATIO) {
    return { offset, horizontal: false, settle: null };
  }

  const next = clampOffset(open ? -ROW_REVEAL_WIDTH + dx : dx);
  const horizontal = Math.abs(dx) >= 8;

  let settle: RowSwipeState["settle"] = null;
  if (open) {
    if (dx >= ROW_REVEAL_WIDTH / 2) settle = "close";
  } else if (dx <= -ROW_SWIPE_THRESHOLD) {
    settle = "open";
  }

  return { offset: next, horizontal, settle };
}

/**
 * Where a row ends up when the finger lifts without a decisive drag: snaps to
 * the nearest end. Keeping this here means the component never has to reason
 * about "half-open", which is the state that produces rows stuck a few pixels
 * out after an aborted gesture.
 */
export function settleOffset(offset: number, settle: "open" | "close" | null): number {
  if (settle === "open") return -ROW_REVEAL_WIDTH;
  if (settle === "close") return 0;
  return offset <= -ROW_REVEAL_WIDTH / 2 ? -ROW_REVEAL_WIDTH : 0;
}
