// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

import { FeedList } from "@/components/FeedList";
import { TagFilter } from "@/components/TagFilter";

afterEach(cleanup);

const feed = {
  id: "f1",
  title: "Blog",
  url: "https://example.com/f.xml",
  tags: [],
  _count: { items: 3 },
  unreadCount: 2,
};

function renderList(feeds: unknown[]) {
  return render(
    <FeedList
      feeds={feeds as never}
      selectedFeedId={null}
      refreshing={null}
      deletingFeed={null}
      onFeedClick={() => {}}
      onRefreshFeed={() => {}}
      onDeleteFeed={() => {}}
    />,
  );
}

describe("FeedList unread badge", () => {
  it("shows the feed's unread count", () => {
    const { container } = renderList([feed]);
    const badge = container.querySelector("[data-feed-unread]");

    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("2");
  });

  it("renders nothing for a feed with zero unread items", () => {
    const { container } = renderList([{ ...feed, unreadCount: 0, _count: { items: 5 } }]);

    expect(container.querySelector("[data-feed-unread]")).toBeNull();
  });

  it("stays quiet when the server did not send a count", () => {
    const { unreadCount, ...withoutCount } = feed;
    void unreadCount;
    const { container } = renderList([withoutCount]);

    expect(container.querySelector("[data-feed-unread]")).toBeNull();
  });

  it("spells out the unread count for screen readers", () => {
    renderList([feed]);

    expect(screen.getByRole("button", { name: /View items from Blog/ })).toHaveAccessibleName(
      /feeds\.unread/,
    );
  });
});

describe("TagFilter unread badge", () => {
  const tags = ["tech", "news"];

  function renderTags(counts: Record<string, number> | undefined) {
    return render(
      <TagFilter
        tags={tags}
        selectedTag={null}
        onTagClick={() => {}}
        unreadCounts={counts}
      />,
    );
  }

  it("shows the unread count for each tag", () => {
    const { container } = renderTags({ tech: 4, news: 1 });
    const badges = Array.from(container.querySelectorAll("[data-tag-unread]"));

    expect(badges.map((badge) => badge.textContent)).toEqual(["4", "1"]);
  });

  it("hides the badge for tags with no unread items", () => {
    const { container } = renderTags({ tech: 0, news: 3 });
    const badges = Array.from(container.querySelectorAll("[data-tag-unread]"));

    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe("3");
  });

  it("renders without counts like before", () => {
    const { container } = renderTags(undefined);

    expect(container.querySelector("[data-tag-unread]")).toBeNull();
    fireEvent.click(screen.getByText("tech"));
  });
});
