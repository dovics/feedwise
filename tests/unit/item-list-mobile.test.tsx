// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ItemList } from "@/components/ItemList";

const labels: Record<string, string> = {
  "items.moreActions": "More actions",
  moreActions: "More actions",
  "items.openOriginal": "Original",
  "items.markAsRead": "Mark as read",
  "items.markAllRead": "全部已读",
  "items.markingAllRead": "标记中…",
  "items.bookmark": "Save for later",
  "items.bookmarkRemove": "Remove bookmark",
  "items.rateUp": "Like",
  "items.rateDown": "Dislike",
  rateUp: "Like",
  rateDown: "Dislike",
  bookmark: "Save for later",
  bookmarkRemove: "Remove bookmark",
};

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => labels[key] ?? key,
}));
vi.mock("@/lib/client/item-events", () => ({ reportItemEvent: vi.fn() }));

afterEach(cleanup);

const item = {
  id: "i1", title: "Rust 1.90", link: "https://example.com/a", description: "body",
  pubDate: "2026-12-01T00:00:00Z", read: false, rating: null, bookmarked: false,
  feed: { id: "f1", title: "Blog", tags: [] },
} as never;

function renderList(overrides: Record<string, unknown> = {}) {
  const onRateItem = vi.fn();
  const onBookmarkItem = vi.fn();
  const utils = render(
    <ItemList
      items={[item]}
      selectedFeedId={null}
      feeds={[]}
      onItemClick={() => {}}
      onMarkAsRead={() => {}}
      onRateItem={onRateItem}
      onBookmarkItem={onBookmarkItem}
      {...overrides}
    />,
  );
  return { ...utils, onRateItem, onBookmarkItem };
}

describe("ItemList on small screens", () => {
  it("keeps the inline actions to open-original and mark-as-read", () => {
    const { container } = renderList();

    // The desktop-only actions (bookmark + rating) are behind a `sm` breakpoint,
    // so < 640px they are not painted next to the title.
    const desktopGroup = container.querySelector("[data-row-actions-desktop]");
    expect(desktopGroup?.className).toContain("hidden");
    expect(desktopGroup?.className).toContain("sm:flex");

    // The menu trigger is the mobile-only replacement.
    const trigger = container.querySelector("[data-row-actions-menu-trigger]");
    expect(trigger?.className).toContain("sm:hidden");

    // What stays visible: the original link and the read tick, both at least
    // 44×44 on touch screens.
    const original = screen.getByRole("link", { name: /original/i });
    expect(original.className).toContain("tap-target");
    const markRead = screen.getByRole("button", { name: /mark .* as read/i });
    expect(markRead.className).toContain("tap-target");
    // `.row-action` is the desktop floor (30px) that `<sm` overrides to 44px.
    expect(original.className).toContain("row-action");
    expect(markRead.className).toContain("row-action");
  });

  it("orders primary actions before the secondary group", () => {
    const { container } = renderList();

    const open = container.querySelector("[data-row-action='open']");
    const read = container.querySelector("[data-row-action='read']");
    const divider = container.querySelector("[data-row-actions-divider]");
    const desktopGroup = container.querySelector("[data-row-actions-desktop]");
    const menu = container.querySelector("[data-row-actions-menu-trigger]");
    expect(open).not.toBeNull();
    expect(read).not.toBeNull();

    // DOM order = visual order: open, read | bookmark/rating, more.
    const actions = Array.from(
      container.querySelectorAll(
        "[data-row-action], [data-row-actions-divider], [data-row-actions-desktop], [data-row-actions-menu-trigger]",
      ),
    );
    expect(actions[0]).toBe(open);
    expect(actions[1]).toBe(read);
    expect(actions[2]).toBe(divider);
    expect(actions[3]).toBe(desktopGroup);
    expect(actions[4]).toBe(menu);

    // The divider only exists on the desktop layout, where both groups show.
    expect(divider?.className).toContain("hidden");
    expect(divider?.className).toContain("sm:block");
  });

  it("puts rating and bookmark into the more menu, with 44px rows", () => {
    const { onRateItem, onBookmarkItem } = renderList();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    const menu = screen.getByRole("menu");
    const entries = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    expect(entries.map((entry) => entry.getAttribute("aria-label"))).toEqual([
      "Like",
      "Dislike",
      "Save for later",
    ]);
    // Every row is a full-width 44px-tall hit area, not a 20px emoji button.
    for (const entry of entries) {
      expect(entry.className).toContain("tap-target");
      expect(entry.className).toContain("w-full");
    }

    fireEvent.click(screen.getByRole("menuitem", { name: "Like" }));
    expect(onRateItem).toHaveBeenCalledWith("i1", 1);

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save for later" }));
    expect(onBookmarkItem).toHaveBeenCalledWith("i1", true);
  });

  it("closes the menu after an action and on Escape", () => {
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Like" }));
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shows the current rating and bookmark state in the menu", () => {
    renderList({
      items: [{ ...(item as object), rating: 1, bookmarked: true }],
    });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Like" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("menuitem", { name: "Remove bookmark" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clicking an active rating in the menu clears it", () => {
    const { onRateItem } = renderList({
      items: [{ ...(item as object), rating: 1 }],
    });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Like" }));
    expect(onRateItem).toHaveBeenCalledWith("i1", null);
  });

  it("omits the menu when the row has no rate or bookmark handler", () => {
    render(
      <ItemList
        items={[item]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
      />,
    );

    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });
});

describe("ItemList end-of-list mark-all-read", () => {
  it("shows the button at the tail when the list ended with unread rows", () => {
    const onMarkAllRead = vi.fn();
    renderList({ hasMore: false, onMarkAllRead });

    const button = screen.getByRole("button", { name: "全部已读" });
    expect(button).toHaveAttribute("data-mark-all-read");
    // In the footer, next to "no more items" — not in the header.
    expect(button.parentElement?.textContent).toContain("items.noMoreItems");
    // 44px on touch screens.
    expect(button.className).toContain("tap-target");

    fireEvent.click(button);
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
  });

  it("hides the button while more pages remain", () => {
    renderList({ hasMore: true, onMarkAllRead: vi.fn() });
    expect(screen.queryByRole("button", { name: "全部已读" })).toBeNull();
  });

  it("hides the button when no row is unread", () => {
    renderList({
      items: [{ ...(item as object), read: true }],
      hasMore: false,
      onMarkAllRead: vi.fn(),
    });
    expect(screen.queryByRole("button", { name: "全部已读" })).toBeNull();
  });

  it("disables the button and says it is working while the bulk call runs", () => {
    renderList({ hasMore: false, onMarkAllRead: vi.fn(), markingAllRead: true });

    const button = screen.getByRole("button", { name: "标记中…" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });

  it("is absent when the page offers no bulk handler (recommended list)", () => {
    render(
      <ItemList
        items={[item]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        hasMore={false}
      />,
    );
    expect(screen.queryByRole("button", { name: "全部已读" })).toBeNull();
  });
});
