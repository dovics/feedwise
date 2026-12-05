// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) =>
    ({ bookmark: "Save for later", bookmarkRemove: "Remove bookmark" })[key] ?? key,
}));
vi.mock("@/lib/client/item-events", () => ({ reportItemEvent: vi.fn() }));

import { BookmarkButton } from "@/components/BookmarkButton";
import { ItemList } from "@/components/ItemList";

afterEach(cleanup);

const item = {
  id: "i1", title: "Rust 1.90", link: "https://example.com/a", description: "body",
  pubDate: "2026-12-01T00:00:00Z", read: false, rating: null, bookmarked: false,
  feed: { id: "f1", title: "Blog", tags: [] },
} as never;

describe("BookmarkButton", () => {
  it("reports the next state on click", () => {
    const onToggle = vi.fn();
    render(<BookmarkButton bookmarked={false} onToggle={onToggle} />);

    fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("reflects the saved state in its pressed state and label", () => {
    const onToggle = vi.fn();
    render(<BookmarkButton bookmarked onToggle={onToggle} />);

    const button = screen.getByRole("button", { name: "Remove bookmark" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledWith(false);
  });
});

describe("ItemList bookmarks", () => {
  it("renders the bookmark control and marks saved rows", () => {
    const onBookmarkItem = vi.fn();
    const { container } = render(
      <ItemList
        items={[{ ...(item as object), bookmarked: true } as never]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
        onBookmarkItem={onBookmarkItem}
      />,
    );

    expect(container.querySelector("[data-bookmark-marker]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove bookmark" }));
    expect(onBookmarkItem).toHaveBeenCalledWith("i1", false);
  });

  it("hides the control when the list has no bookmark handler", () => {
    const { container } = render(
      <ItemList
        items={[item]}
        selectedFeedId={null}
        feeds={[]}
        onItemClick={() => {}}
        onMarkAsRead={() => {}}
      />,
    );

    expect(container.querySelector("[data-bookmark-marker]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save for later" })).toBeNull();
  });
});
