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
    expect(marker?.querySelector("svg")).not.toBeNull();
  });

  it("renders no marker for an already-read item", () => {
    const { container } = render(
      <ItemList items={[{ ...(item as object), read: true } as never]} selectedFeedId={null} feeds={[]}
        onItemClick={() => {}} onMarkAsRead={() => {}} />,
    );
    expect(container.querySelector("[data-unread-marker]")).toBeNull();
  });

  it("keeps the marker inline with the clamped title inside one flex row", () => {
    const { container } = render(
      <ItemList items={[item]} selectedFeedId={null} feeds={[]} onItemClick={() => {}} onMarkAsRead={() => {}} />,
    );
    const marker = container.querySelector("[data-unread-marker]") as HTMLElement;
    const title = marker.parentElement?.querySelector(".line-clamp-2") as HTMLElement;
    const anchor = marker.parentElement as HTMLElement;

    // Marker and title must share the same flex container: an inline marker next
    // to a `display: -webkit-box` title would be forced onto its own line.
    expect(title.parentElement).toBe(anchor);
    expect(anchor.tagName).toBe("A");
    expect(anchor.classList.contains("flex")).toBe(true);
    expect(anchor.classList.contains("items-baseline")).toBe(true);

    // Marker must not shrink; title must be allowed to shrink and clamp.
    expect(marker.classList.contains("shrink-0")).toBe(true);
    expect(title.classList.contains("min-w-0")).toBe(true);
    expect(title.classList.contains("flex-1")).toBe(true);
  });
});
