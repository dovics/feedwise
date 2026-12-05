/**
 * Geometry for the sidebar drawer's touch gestures.
 *
 * Kept apart from the component so the thresholds are testable without
 * synthesising touch sequences, and so "when should a swipe do nothing?" is
 * answered in one place — that rule is what keeps a page scroll working when
 * the finger happens to start near the left edge.
 */

/** Width of the invisible strip along the left edge that starts a drag-open. */
export const EDGE_WIDTH = 20;

/** Horizontal distance a gesture has to cover before it counts. */
export const SWIPE_THRESHOLD = 60;

export type SwipeGesture = {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  /** The touch started inside the left-edge strip. */
  fromEdge: boolean;
  /** The touch started inside the open drawer. */
  insideSidebar: boolean;
};

export type SwipeOutcome = "open" | "close" | null;

/**
 * Decides what a finished touch gesture should do.
 *
 * - A right swipe from the left edge opens the drawer.
 * - A left swipe that started inside the drawer closes it.
 * - A mostly vertical gesture is a scroll, not a swipe, and is ignored.
 *
 * The vertical check is the important one: without it, scrolling a list with
 * the thumb resting near the left edge would open the drawer on every scroll.
 */
export function resolveSwipe({
  startX,
  startY,
  endX,
  endY,
  fromEdge,
  insideSidebar,
}: SwipeGesture): SwipeOutcome {
  const dx = endX - startX;
  const dy = endY - startY;

  // Mostly-vertical motion belongs to the page, whatever the horizontal delta.
  if (Math.abs(dy) > Math.abs(dx)) {
    return null;
  }

  if (fromEdge && dx >= SWIPE_THRESHOLD) {
    return "open";
  }

  if (insideSidebar && dx <= -SWIPE_THRESHOLD) {
    return "close";
  }

  return null;
}
