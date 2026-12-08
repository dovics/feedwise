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
 * a thumb hits reliably. Controls now say *how prominent* they are through the
 * shared height scale (`docs/design-language.md`: `.control-sm` 32px / `.
 * control` 36px / `.control-lg` 44px), which collapses to 44px below `sm`;
 * `.row-action` is the same floor for the row icons, and `.tap-target` is the
 * older one-off class still used by a few dropdown rows. Any of them is a
 * valid declaration of the touch minimum; the actual pixel measurement is
 * verified in Chromium at 375px (see the issue's walkthrough).
 */
const HEIGHT_TOKENS = ["control", "control-sm", "control-lg", "row-action", "tap-target"];

function heightToken(element: HTMLElement): string | undefined {
  return Array.from(element.classList).find((name) => HEIGHT_TOKENS.includes(name));
}

function expectTapTarget(element: HTMLElement, label: string) {
  expect(heightToken(element), `${label} carries a control-height token`).toBeDefined();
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
