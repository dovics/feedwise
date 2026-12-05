import { describe, expect, it } from "vitest";
import {
  EDGE_WIDTH,
  SWIPE_THRESHOLD,
  resolveSwipe,
} from "@/lib/client/swipe";

/**
 * Gesture geometry for the sidebar drawer. Kept pure so the "should this
 * gesture do anything?" decision can be tested without synthesising touch
 * events, and so the thresholds live in one place.
 */
describe("resolveSwipe", () => {
  const base = { startY: 100, endY: 100, fromEdge: false, insideSidebar: false };

  it("opens the drawer on a right swipe that starts at the left edge", () => {
    expect(
      resolveSwipe({ ...base, startX: 5, endX: 5 + SWIPE_THRESHOLD, fromEdge: true }),
    ).toBe("open");
  });

  it("does not open when the right swipe starts away from the edge", () => {
    expect(
      resolveSwipe({ ...base, startX: 100, endX: 100 + SWIPE_THRESHOLD, fromEdge: false }),
    ).toBeNull();
  });

  it("closes the drawer on a left swipe inside it", () => {
    expect(
      resolveSwipe({ ...base, startX: 200, endX: 200 - SWIPE_THRESHOLD, insideSidebar: true }),
    ).toBe("close");
  });

  it("does not close the drawer on a left swipe outside it", () => {
    expect(
      resolveSwipe({ ...base, startX: 200, endX: 200 - SWIPE_THRESHOLD, insideSidebar: false }),
    ).toBeNull();
  });

  it("ignores swipes shorter than the threshold", () => {
    expect(
      resolveSwipe({ ...base, startX: 5, endX: 5 + SWIPE_THRESHOLD - 1, fromEdge: true }),
    ).toBeNull();
    expect(
      resolveSwipe({ ...base, startX: 200, endX: 201, insideSidebar: true }),
    ).toBeNull();
  });

  it("ignores gestures that are mostly vertical, so page scrolling still works", () => {
    expect(
      resolveSwipe({
        ...base,
        startX: 5,
        endX: 5 + SWIPE_THRESHOLD,
        endY: 100 + SWIPE_THRESHOLD * 2,
        fromEdge: true,
      }),
    ).toBeNull();
  });

  it("exposes the left-edge width the gesture starts from", () => {
    expect(EDGE_WIDTH).toBe(20);
    expect(SWIPE_THRESHOLD).toBe(60);
  });
});
