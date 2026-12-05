// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FilterTabs } from "@/components/FilterTabs";
import { SortToggle } from "@/components/SortToggle";
import { TagFilter } from "@/components/TagFilter";
import { BookmarkButton } from "@/components/BookmarkButton";
import { RatingButtons } from "@/components/RatingButtons";
import { FeedList } from "@/components/FeedList";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

afterEach(cleanup);

/**
 * Every control below `sm` must be at least 44×44 — the smallest touch target
 * a thumb hits reliably. `.tap-target` sets the minimum only on narrow
 * viewports (the desktop row keeps its compact density), so each control just
 * has to carry the class; the actual measurement is verified in Chromium at
 * 375px (see the issue's walkthrough).
 */
function expectTapTarget(element: HTMLElement, label: string) {
  expect(element.className, label).toContain("tap-target");
}

describe("touch targets on the list header", () => {
  it("gives the read-status tabs 44px targets", () => {
    render(<FilterTabs currentFilter="all" onFilterChange={() => {}} />);
    for (const tab of screen.getAllByRole("tab")) {
      expectTapTarget(tab as HTMLElement, tab.textContent ?? "");
    }
  });

  it("gives the sort toggle 44px targets", () => {
    render(<SortToggle value="priority" onChange={() => {}} />);
    for (const button of screen.getAllByRole("button")) {
      expectTapTarget(button as HTMLElement, button.textContent ?? "");
    }
  });

  it("gives the tag chips 44px targets", () => {
    render(
      <TagFilter tags={["技术"]} selectedTag={null} onTagClick={() => {}} unreadCounts={{ 技术: 3 }} />,
    );
    for (const chip of screen.getAllByRole("listitem")) {
      expectTapTarget(chip as HTMLElement, chip.textContent ?? "");
    }
  });
});

describe("touch targets in the drawer", () => {
  it("gives the per-feed refresh and unsubscribe buttons 44px targets", () => {
    render(
      <FeedList
        feeds={[
          {
            id: "f1",
            title: "Blog",
            url: "https://example.com/f.xml",
            tags: [],
            consecutiveFailures: 0,
            _count: { items: 2 },
          } as never,
        ]}
        selectedFeedId={null}
        refreshing={null}
        deletingFeed={null}
        onFeedClick={() => {}}
        onRefreshFeed={() => {}}
        onDeleteFeed={() => {}}
      />,
    );

    expectTapTarget(screen.getByRole("button", { name: /Refresh Blog/ }), "refresh");
    expectTapTarget(screen.getByRole("button", { name: /Unsubscribe from Blog/ }), "unsubscribe");
    expectTapTarget(screen.getByRole("button", { name: /View items from Blog/ }), "feed row");
  });
});

describe("touch targets for rating and bookmarking", () => {
  it("gives the rating buttons 44px targets", () => {
    render(<RatingButtons rating={null} onRate={() => {}} />);
    for (const button of screen.getAllByRole("button")) {
      expectTapTarget(button as HTMLElement, button.getAttribute("aria-label") ?? "");
    }
  });

  it("gives the bookmark button a 44px target", () => {
    render(<BookmarkButton bookmarked={false} onToggle={() => {}} />);
    expectTapTarget(screen.getByRole("button"), "bookmark");
  });
});
