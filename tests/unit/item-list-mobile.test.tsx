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
  "items.markReadAbove": "Mark {count} above as read",
  "items.readingAbove": "Marking…",
  "items.bookmark": "Save for later",
  "items.bookmarkRemove": "Remove bookmark",
  "items.rateUp": "Like",
  "items.rateDown": "Dislike",
  rateUp: "Like",
  rateDown: "Dislike",
  bookmark: "Save for later",
  bookmarkRemove: "Remove bookmark",
  markReadAbove: "Mark {count} above as read",
  readingAbove: "Marking…",
};

vi.mock("next-intl", () => ({
  // The count-bearing labels are asserted verbatim, so interpolate `{count}`
  // the way the real formatter would.
  useTranslations: () => (key: string, values?: { count?: number }) => {
    const template = labels[key] ?? key;
    return values?.count === undefined
      ? template
      : template.replace(/\{count\}/g, String(values.count));
  },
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
    const markRead = screen.getByRole("button", { name: /mark .* as read/i });
    // `.row-action` is the desktop 32px step that `<sm` overrides to 44px.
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
    // Open-original and mark-as-read moved off the row into this menu: three
    // 44px targets beside the title left a 375px screen with 143px of title.
    expect(entries.map((entry) => entry.getAttribute("aria-label"))).toEqual([
      "Open original article: Rust 1.90 (opens in new tab)",
      "Mark Rust 1.90 as read",
      "Like",
      "Dislike",
      "Save for later",
    ]);
    // Every row is a full-width control-height hit area, not a 20px emoji
    // button; `.control` is 44px below `sm`.
    for (const entry of entries) {
      expect(entry.className).toContain("control");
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

  it("still offers open-original and mark-as-read when the row has no rate or bookmark handler", () => {
    // The phone row has no other action buttons, so the menu is not optional
    // even on the recommended list: it carries the two primary actions.
    render(
      <ItemList
        items={[item]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const entries = Array.from(screen.getByRole("menu").querySelectorAll('[role="menuitem"]'));
    expect(entries.map((entry) => entry.getAttribute("aria-label"))).toEqual([
      "Open original article: Rust 1.90 (opens in new tab)",
      "Mark Rust 1.90 as read",
    ]);
    expect(screen.queryByRole("menuitem", { name: "Like" })).toBeNull();
  });

  it("hides the inline open and read controls below sm, keeping them from sm up", () => {
    const { container } = renderList();
    const open = container.querySelector("[data-row-action='open']");
    const read = container.querySelector("[data-row-action='read']");
    // Phone: the menu owns both; desktop: the row keeps its icon pair.
    expect(open?.className).toContain("hidden");
    expect(open?.className).toContain("sm:inline-flex");
    expect(read?.className).toContain("hidden");
    expect(read?.className).toContain("sm:inline-flex");
  });

  it("does not render the menu when the item has no link and no unread state", () => {
    renderList({
      items: [{ ...(item as object), link: null, read: true }],
      onRateItem: undefined,
      onBookmarkItem: undefined,
    });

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
    // 44px on touch screens (`.control` collapses to the touch minimum).
    expect(button.className).toContain("control");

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

function unread(id: string) {
  return {
    id,
    title: `Title ${id}`,
    link: `https://example.com/${id}`,
    description: "",
    pubDate: "2026-12-01T00:00:00Z",
    read: false,
    rating: null,
    bookmarked: false,
    feed: { id: "f1", title: "Blog", tags: [] },
  } as never;
}

describe("ItemList mark-read-above", () => {
  it("offers the desktop icon only on rows with unread rows above", () => {
    const { container } = render(
      <ItemList
        items={[unread("i1"), unread("i2"), unread("i3")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onMarkReadAbove={vi.fn()}
      />,
    );

    const buttons = Array.from(container.querySelectorAll("[data-mark-read-above]"));
    expect(buttons).toHaveLength(2);
    // The first row has nothing above it: no button, only a spacer that holds
    // the column so its action cluster lines up with the rows below.
    expect(buttons[0].getAttribute("aria-label")).toBe("Mark 1 above as read");
    expect(buttons[1].getAttribute("aria-label")).toBe("Mark 2 above as read");
  });

  it("reserves the mark-above slot on rows with nothing above, so the action columns line up", () => {
    const { container } = render(
      <ItemList
        items={[unread("i1"), unread("i2"), unread("i3")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onMarkReadAbove={vi.fn()}
      />,
    );

    const rows = Array.from(container.querySelectorAll("article"));
    // Row 0 has the spacer; rows 1 and 2 have the real button.
    expect(rows[0].querySelector("[data-mark-read-above-spacer]")).not.toBeNull();
    expect(rows[0].querySelector("[data-mark-read-above]")).toBeNull();
    expect(rows[1].querySelector("[data-mark-read-above-spacer]")).toBeNull();

    const spacer = rows[0].querySelector("[data-mark-read-above-spacer]") as HTMLElement;
    const button = rows[1].querySelector("[data-mark-read-above]") as HTMLElement;
    // Same width token, same responsive visibility; the spacer just stays
    // invisible and out of the tab order.
    expect(spacer.className).toContain("row-action");
    expect(spacer.className).toContain("hidden");
    expect(spacer.className).toContain("sm:inline-flex");
    expect(spacer.getAttribute("aria-hidden")).toBe("true");
    expect(button.className).toContain("row-action");
    expect(button.className).toContain("sm:inline-flex");
  });

  it("adds no spacer when there is no mark-above handler to align with", () => {
    const { container } = render(
      <ItemList
        items={[unread("i1"), unread("i2")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
      />,
    );

    expect(container.querySelector("[data-mark-read-above-spacer]")).toBeNull();
  });

  it("hides the desktop icon until the row is hovered or focused", () => {
    const { container } = render(
      <ItemList
        items={[unread("i1"), unread("i2")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onMarkReadAbove={vi.fn()}
      />,
    );

    const row = container.querySelector("article") as HTMLElement;
    expect(row.className).toContain("group");

    const button = container.querySelector("[data-mark-read-above]") as HTMLElement;
    // `.hover-reveal` is the opacity-0 half, wrapped in `@media (hover: hover)`
    // so a touch device at `sm`+ (where the mobile menu is hidden) still sees
    // the button instead of an unreachable action.
    expect(button.className).toContain("hover-reveal");
    expect(button.className).toContain("group-hover:opacity-100");
    expect(button.className).toContain("group-focus-within:opacity-100");
    // Desktop only: the phone reaches the same action through the menu.
    expect(button.className).toContain("hidden");
    expect(button.className).toContain("sm:inline-flex");
  });

  it("does not count already-read rows above as work to do", () => {
    render(
      <ItemList
        items={[{ ...(unread("i1") as object), read: true } as never, unread("i2"), unread("i3")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onMarkReadAbove={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Mark 1 above as read" })).toBeInTheDocument();
  });

  it("is absent when the page offers no handler (recommended list)", () => {
    const { container } = render(
      <ItemList
        items={[unread("i1"), unread("i2")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
      />,
    );
    expect(container.querySelector("[data-mark-read-above]")).toBeNull();
  });

  it("runs the same request from the mobile more-menu, with the count in the label", () => {
    const onMarkReadAbove = vi.fn();
    render(
      <ItemList
        items={[unread("i1"), unread("i2")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onRateItem={vi.fn()}
        onBookmarkItem={vi.fn()}
        onMarkReadAbove={onMarkReadAbove}
      />,
    );

    // Second row's menu: one row above it.
    const triggers = screen.getAllByRole("button", { name: "More actions" });
    fireEvent.click(triggers[1]);

    const entry = screen.getByRole("menuitem", { name: "Mark 1 above as read" });
    expect(entry.className).toContain("control");
    expect(entry.parentElement?.textContent).toContain("Mark 1 above as read");

    fireEvent.click(entry);
    expect(onMarkReadAbove).toHaveBeenCalledWith("i2");
    // The menu closes like every other action.
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the mobile entry disabled while its request is in flight", () => {
    render(
      <ItemList
        items={[unread("i1"), unread("i2")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onRateItem={vi.fn()}
        onBookmarkItem={vi.fn()}
        onMarkReadAbove={vi.fn()}
        markingReadAboveId="i2"
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "More actions" })[1]);
    const entry = screen.getByRole("menuitem", { name: "Marking…" });
    expect(entry).toBeDisabled();
    expect(entry).toHaveAttribute("aria-busy", "true");
  });
});

describe("phone row regressions", () => {
  it("dims a read row without making its sliding surface transparent", () => {
    // `opacity-*` on the sliding surface also fades the surface's own
    // background, so the hidden swipe rail underneath bleeds through a read
    // row. Read state must be expressed on the content, never on the layer
    // that sits above the rail.
    const { container } = render(
      <ItemList
        items={[{ ...(unread("i1") as object), read: true } as never]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
      />,
    );

    const surface = container.querySelector("[data-row-swipe-surface]") as HTMLElement;
    expect(surface.className).not.toMatch(/\bopacity-(?:50|60)\b/);
    // The content itself still dims.
    const content = surface.querySelector("[data-row-content]") as HTMLElement;
    expect(content.className).toContain("opacity-60");
  });

  it("renders the more menu in a portal so row overflow cannot clip it", () => {
    render(
      <ItemList
        items={[unread("i1"), unread("i2")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onRateItem={vi.fn()}
        onBookmarkItem={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "More actions" })[0]);
    const menu = screen.getByRole("menu");
    // The article clips its children (`overflow-hidden` bounds the swipe
    // rail), and each sliding surface establishes its own stacking context.
    // A menu left inside the article is clipped and overlapped by the row
    // below; portalling it to <body> puts it above every row.
    expect(menu.closest("article")).toBeNull();
    expect(menu.parentElement).toBe(document.body);
    expect(menu.className).toContain("fixed");
    expect(menu.className).toContain("z-50");
  });

  it("keeps every menu entry, including mark-above-read, reachable on a phone", () => {
    render(
      <ItemList
        items={[unread("i1"), unread("i2")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onRateItem={vi.fn()}
        onBookmarkItem={vi.fn()}
        onMarkReadAbove={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "More actions" })[1]);
    const menu = screen.getByRole("menu");
    expect(menu.querySelector("[data-mark-read-above-menu]")).not.toBeNull();
    expect(screen.getByRole("menuitem", { name: "Mark 1 above as read" })).toBeInTheDocument();
    // The menu is no longer nested in the clipped row; all six entries are
    // present in the portalled panel.
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(6);
  });

  it("closes the portalled menu on an outside tap", () => {
    render(
      <ItemList
        items={[unread("i1")]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onRateItem={vi.fn()}
        onBookmarkItem={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    // The trigger lives in the row, the panel in <body>; a tap on the trigger
    // counts as outside the panel and closes it, as before.
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
