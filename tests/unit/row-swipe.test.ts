import { describe, expect, it } from "vitest";
import {
  ROW_REVEAL_WIDTH,
  ROW_SWIPE_THRESHOLD,
  clampOffset,
  resolveRowSwipe,
  settleOffset,
} from "@/lib/client/row-swipe";

/**
 * Geometry for swipe-to-reveal on a list row. Pure, so the questions that
 * matter — "did this gesture belong to the page?", "how far does the row
 * travel?", "where does it end up?" — are answered without touch events.
 */
describe("resolveRowSwipe", () => {
  const closed = { offset: 0, open: false };
  const opened = { offset: -ROW_REVEAL_WIDTH, open: true };

  it("follows the finger while dragging left from a closed row", () => {
    const state = resolveRowSwipe({ startX: 200, startY: 100, x: 200 - 40, y: 101, ...closed });
    expect(state.offset).toBe(-40);
    expect(state.horizontal).toBe(true);
  });

  it("opens once the drag passes the threshold", () => {
    const short = resolveRowSwipe({ startX: 200, startY: 100, x: 200 - (ROW_SWIPE_THRESHOLD - 1), y: 100, ...closed });
    expect(short.settle).toBeNull();
    const long = resolveRowSwipe({ startX: 200, startY: 100, x: 200 - ROW_SWIPE_THRESHOLD, y: 100, ...closed });
    expect(long.settle).toBe("open");
  });

  it("treats a mostly-vertical drag as a scroll and leaves the row alone", () => {
    const state = resolveRowSwipe({ startX: 200, startY: 100, x: 160, y: 320, ...closed });
    expect(state.horizontal).toBe(false);
    expect(state.settle).toBeNull();
    expect(state.offset).toBe(0);
  });

  it("does not open on a right swipe from a closed row", () => {
    const state = resolveRowSwipe({ startX: 100, startY: 100, x: 300, y: 100, ...closed });
    expect(state.settle).toBeNull();
    expect(state.offset).toBe(0);
  });

  it("closes an open row on a right drag past half the reveal", () => {
    const halfway = resolveRowSwipe({
      startX: 100, startY: 100, x: 100 + ROW_REVEAL_WIDTH / 2, y: 100, ...opened,
    });
    expect(halfway.settle).toBe("close");
  });

  it("keeps an open row open on a small nudge", () => {
    const state = resolveRowSwipe({ startX: 100, startY: 100, x: 118, y: 100, ...opened });
    expect(state.settle).toBeNull();
  });

  it("does not let a row close past its resting place on a left drag", () => {
    const state = resolveRowSwipe({ startX: 100, startY: 100, x: 40, y: 100, ...opened });
    expect(state.offset).toBeLessThanOrEqual(-ROW_REVEAL_WIDTH);
  });
});

describe("clampOffset", () => {
  it("refuses a positive offset", () => {
    expect(clampOffset(30)).toBe(0);
  });

  it("stops at the reveal width", () => {
    expect(clampOffset(-ROW_REVEAL_WIDTH)).toBe(-ROW_REVEAL_WIDTH);
  });

  it("rubber-bands overshoot instead of opening a blank gutter", () => {
    const dragged = clampOffset(-(ROW_REVEAL_WIDTH + 100));
    expect(dragged).toBeLessThan(-ROW_REVEAL_WIDTH);
    expect(dragged).toBeGreaterThan(-(ROW_REVEAL_WIDTH + 40));
  });
});

describe("settleOffset", () => {
  it("snaps open when the gesture decided open", () => {
    expect(settleOffset(-20, "open")).toBe(-ROW_REVEAL_WIDTH);
  });

  it("snaps closed when the gesture decided close", () => {
    expect(settleOffset(-120, "close")).toBe(0);
  });

  it("falls back to the nearest end for an undecided release", () => {
    expect(settleOffset(-ROW_REVEAL_WIDTH / 2 - 1, null)).toBe(-ROW_REVEAL_WIDTH);
    expect(settleOffset(-ROW_REVEAL_WIDTH / 2 + 1, null)).toBe(0);
  });
});
