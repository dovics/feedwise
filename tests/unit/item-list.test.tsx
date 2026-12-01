// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ItemList } from "@/components/ItemList";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("@/lib/client/item-events", () => ({ reportItemEvent: vi.fn() }));

afterEach(cleanup);

const item = {
  id: "i1", title: "Rust 1.90", link: "https://example.com/a", description: "body",
  pubDate: "2026-12-01T00:00:00Z", read: false, rating: null,
  feed: { id: "f1", title: "Blog", tags: [] },
} as never;

describe("ItemList", () => {
  it("prefixes unread titles with an accent marker that is hidden from AT", () => {
    const { container } = render(
      <ItemList items={[item]} selectedFeedId={null} feeds={[]} onItemClick={() => {}} onMarkAsRead={() => {}} />,
    );
    const marker = container.querySelector("[data-unread-marker]");
    expect(marker).not.toBeNull();
    expect(marker?.getAttribute("aria-hidden")).toBe("true");
    expect(marker?.textContent).toBe("›");
  });

  it("renders no marker for an already-read item", () => {
    const { container } = render(
      <ItemList items={[{ ...(item as object), read: true } as never]} selectedFeedId={null} feeds={[]}
        onItemClick={() => {}} onMarkAsRead={() => {}} />,
    );
    expect(container.querySelector("[data-unread-marker]")).toBeNull();
  });
});
