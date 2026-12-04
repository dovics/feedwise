// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  FEED_ERROR_PREVIEW_LENGTH,
  FEED_FAILURE_WARNING_THRESHOLD,
  FeedList,
} from "@/components/FeedList";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

afterEach(cleanup);

const feed = { id: "f1", title: "Blog", url: "https://example.com/f.xml", tags: [], _count: { items: 3 } };

function renderList(feeds: unknown[]) {
  return render(
    <FeedList feeds={feeds as never} selectedFeedId="f1" refreshing={null} deletingFeed={null}
      onFeedClick={() => {}} onRefreshFeed={() => {}} onDeleteFeed={() => {}} />,
  );
}

describe("FeedList", () => {
  it("marks the selected row with a terminal marker and selection background", () => {
    const { container } = renderList([feed]);
    expect(container.querySelector("[data-feed-marker]")?.textContent).toBe("▸");
    expect(screen.getByRole("button", { name: "View items from Blog" }).className).toContain("bg-[var(--theme-selection)]");
  });

  it("renders a healthy feed exactly as before: no warning icon or tooltip", () => {
    const { container } = renderList([
      { ...feed, consecutiveFailures: 0, lastError: null, nextFetchAt: null },
    ]);
    const button = screen.getByRole("button", { name: "View items from Blog" });
    fireEvent.mouseEnter(button);
    fireEvent.focus(button);

    expect(container.querySelector("[data-feed-failure-icon]")).toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(button).not.toHaveAttribute("aria-describedby");
  });

  it("stays quiet below the failure threshold", () => {
    const { container } = renderList([
      { ...feed, consecutiveFailures: FEED_FAILURE_WARNING_THRESHOLD - 1, lastError: "boom" },
    ]);
    fireEvent.mouseEnter(screen.getByRole("button", { name: "View items from Blog" }));

    expect(container.querySelector("[data-feed-failure-icon]")).toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("flags a feed at the failure threshold and shows error details on hover", () => {
    const { container } = renderList([
      {
        ...feed,
        consecutiveFailures: FEED_FAILURE_WARNING_THRESHOLD,
        lastError: "getaddrinfo ENOTFOUND broken.example.com",
        nextFetchAt: "2026-12-04T15:30:00.000Z",
      },
    ]);

    expect(container.querySelector("[data-feed-failure-icon]")).not.toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();

    const button = screen.getByRole("button", { name: /View items from Blog, feeds\.failing/ });
    fireEvent.mouseEnter(button);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("getaddrinfo ENOTFOUND broken.example.com");
    expect(tooltip.textContent).toContain(String(FEED_FAILURE_WARNING_THRESHOLD));
    // nextFetchAt is rendered as a human-readable local time, not the raw ISO string.
    expect(tooltip.textContent).toContain("feeds.nextRetry");
    expect(tooltip.textContent).not.toContain("2026-12-04T15:30:00.000Z");
    expect(button).toHaveAttribute("aria-describedby", tooltip.id);
    // Hovering must not interfere with selecting the feed.
    expect(button).toHaveAttribute("aria-current", "true");

    fireEvent.mouseLeave(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("also reveals the tooltip on keyboard focus, and hides it on blur", () => {
    renderList([{ ...feed, consecutiveFailures: 5, lastError: "HTTP 503" }]);
    const button = screen.getByRole("button", { name: /View items from Blog, feeds\.failing/ });

    fireEvent.focus(button);
    expect(screen.getByRole("tooltip").textContent).toContain("HTTP 503");

    fireEvent.blur(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("truncates a long lastError to the preview length", () => {
    const longError = "x".repeat(FEED_ERROR_PREVIEW_LENGTH + 50);
    renderList([{ ...feed, consecutiveFailures: 5, lastError: longError }]);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /View items from Blog/ }));

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).not.toContain(longError);
    expect(tooltip.textContent).toContain(`${"x".repeat(FEED_ERROR_PREVIEW_LENGTH)}…`);
  });

  it("renders a failing feed without nextFetchAt or lastError gracefully", () => {
    renderList([{ ...feed, consecutiveFailures: 4, lastError: null, nextFetchAt: null }]);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /View items from Blog/ }));

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("feeds.unknownError");
    expect(tooltip.textContent).not.toContain("feeds.nextRetry");
  });
});
