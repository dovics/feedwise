// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ItemList } from "@/components/ItemList";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("@/lib/client/item-events", () => ({ reportItemEvent: vi.fn() }));

afterEach(cleanup);

const item = {
  id: "i1", title: "Rust 1.90", link: "https://example.com/a", description: "body",
  pubDate: "2026-12-01T00:00:00Z", read: false, rating: null, bookmarked: false,
  feed: { id: "f1", title: "Blog", tags: [] },
} as never;

/**
 * Swipe-to-reveal wiring. The geometry is covered by
 * `tests/unit/row-swipe.test.ts`; here we check the component reacts to a real
 * touch sequence and that the non-gesture path (`⋯` menu) still exists.
 */
function touch(target: Element, type: "touchstart" | "touchmove" | "touchend", x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: type === "touchend" ? [] : [{ clientX: x, clientY: y }],
  });
  Object.defineProperty(event, "changedTouches", { value: [{ clientX: x, clientY: y }] });
  act(() => {
    target.dispatchEvent(event);
  });
}

function renderList(overrides: Record<string, unknown> = {}) {
  const onMarkAsRead = vi.fn();
  const onBookmarkItem = vi.fn();
  const utils = render(
    <ItemList
      items={[item]}
      selectedFeedId={null}
      feeds={[]}
      onItemClick={() => {}}
      onMarkAsRead={onMarkAsRead}
      onBookmarkItem={onBookmarkItem}
      {...overrides}
    />,
  );
  return { ...utils, onMarkAsRead, onBookmarkItem };
}

describe("ItemList swipe-to-reveal", () => {
  it("renders an inert action rail while the row is closed", () => {
    const { container } = renderList();
    const rail = container.querySelector("[data-row-swipe-rail]") as HTMLElement;
    expect(rail).not.toBeNull();
    expect(rail.getAttribute("aria-hidden")).toBe("true");
    // Hidden from pointer and keyboard until the row is opened.
    expect(rail.hasAttribute("inert")).toBe(true);
    expect(rail.className).toContain("sm:hidden");
  });

  it("opens the rail on a left swipe past the threshold", () => {
    const { container } = renderList();
    const surface = container.querySelector("[data-row-swipe-surface]") as HTMLElement;
    touch(surface, "touchstart", 300, 100);
    touch(surface, "touchmove", 240, 102);
    touch(surface, "touchend", 240, 102);

    const rail = container.querySelector("[data-row-swipe-rail]") as HTMLElement;
    expect(rail.getAttribute("aria-hidden")).toBe("false");
    expect(rail.hasAttribute("inert")).toBe(false);
  });

  it("ignores a mostly-vertical drag so the list still scrolls", () => {
    const { container } = renderList();
    const surface = container.querySelector("[data-row-swipe-surface]") as HTMLElement;
    touch(surface, "touchstart", 300, 100);
    touch(surface, "touchmove", 280, 300);
    touch(surface, "touchend", 280, 300);

    expect((container.querySelector("[data-row-swipe-rail]") as HTMLElement).getAttribute("aria-hidden")).toBe("true");
  });

  it("does not open on a right swipe", () => {
    const { container } = renderList();
    const surface = container.querySelector("[data-row-swipe-surface]") as HTMLElement;
    touch(surface, "touchstart", 100, 100);
    touch(surface, "touchmove", 260, 100);
    touch(surface, "touchend", 260, 100);

    expect((container.querySelector("[data-row-swipe-rail]") as HTMLElement).getAttribute("aria-hidden")).toBe("true");
  });

  it("closes again when the open row is tapped", async () => {
    const { container } = renderList();
    const surface = container.querySelector("[data-row-swipe-surface]") as HTMLElement;
    touch(surface, "touchstart", 300, 120);
    touch(surface, "touchmove", 220, 120);
    touch(surface, "touchend", 220, 120);
    expect((container.querySelector("[data-row-swipe-rail]") as HTMLElement).getAttribute("aria-hidden")).toBe("false");

    // Wait out the window in which the browser's synthetic post-swipe click is
    // swallowed; a later tap is a real tap and closes the rail.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    fireEvent.click(surface.querySelector("a[href^='/reader/']") as HTMLElement);
    expect((container.querySelector("[data-row-swipe-rail]") as HTMLElement).getAttribute("aria-hidden")).toBe("true");
  });

  it("marks the item read from the revealed rail", () => {
    const { container, onMarkAsRead } = renderList();
    const surface = container.querySelector("[data-row-swipe-surface]") as HTMLElement;
    touch(surface, "touchstart", 300, 120);
    touch(surface, "touchmove", 200, 120);
    touch(surface, "touchend", 200, 120);

    fireEvent.click(container.querySelector("[data-swipe-action='read']") as HTMLElement);
    expect(onMarkAsRead).toHaveBeenCalledWith("i1", "dismiss");
  });

  it("toggles the bookmark from the revealed rail", () => {
    const { container, onBookmarkItem } = renderList();
    const surface = container.querySelector("[data-row-swipe-surface]") as HTMLElement;
    touch(surface, "touchstart", 300, 120);
    touch(surface, "touchmove", 200, 120);
    touch(surface, "touchend", 200, 120);

    fireEvent.click(container.querySelector("[data-swipe-action='bookmark']") as HTMLElement);
    expect(onBookmarkItem).toHaveBeenCalledWith("i1", true);
  });

  it("keeps the more menu as the non-gesture path to the same actions", () => {
    // A swipe is invisible and unreachable by keyboard. The three menu entries
    // must remain, or the actions only exist for people who guess the gesture.
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "moreActions" }));
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThanOrEqual(3);
  });
});
