// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FeedList } from "@/components/FeedList";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));

afterEach(cleanup);

const feed = { id: "f1", title: "Blog", url: "https://example.com/f.xml", tags: [], _count: { items: 3 } };

describe("FeedList", () => {
  it("marks the selected row with a terminal marker and selection background", () => {
    const { container } = render(
      <FeedList feeds={[feed] as never} selectedFeedId="f1" refreshing={null} deletingFeed={null}
        onFeedClick={() => {}} onRefreshFeed={() => {}} onDeleteFeed={() => {}} />,
    );
    expect(container.querySelector("[data-feed-marker]")?.textContent).toBe("▸");
    expect(screen.getByRole("button", { name: "View items from Blog" }).className).toContain("bg-[var(--theme-selection)]");
  });
});
