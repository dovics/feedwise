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

function failureButton(name: RegExp = /feeds\.failureDetails/) {
  return screen.getByRole("button", { name });
}

describe("FeedList", () => {
  it("marks the selected row with a terminal marker and selection background", () => {
    const { container } = renderList([feed]);
    expect(container.querySelector("[data-feed-marker] svg")).not.toBeNull();
    expect(screen.getByRole("button", { name: "View items from Blog" }).className).toContain("bg-[var(--theme-selection)]");
  });

  it("renders a healthy feed with no warning indicator, metadata or tooltip", () => {
    const { container } = renderList([
      {
        ...feed,
        consecutiveFailures: 0,
        lastError: null,
        nextFetchAt: null,
        lastSuccessAt: "2026-12-01T10:00:00.000Z",
        lastErrorAt: null,
      },
    ]);

    expect(container.querySelector("[data-feed-failure-icon]")).toBeNull();
    expect(container.querySelector("[data-feed-health-meta]")).toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows a visible yellow warning indicator from the first failure", () => {
    const { container } = renderList([
      {
        ...feed,
        consecutiveFailures: 1,
        lastError: "HTTP 503",
        lastErrorAt: "2026-12-04T15:30:00.000Z",
      },
    ]);

    const icon = container.querySelector("[data-feed-failure-icon]");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("data-feed-failure-level")).toBe("warning");
    expect(icon?.className).toContain("text-warning");
    expect(icon?.className).not.toContain("text-danger");
    // One failure still labels the feed as failing for screen readers.
    expect(
      screen.getByRole("button", { name: /View items from Blog, feeds\.failing/ }),
    ).toBeInTheDocument();
  });

  it("escalates to red at the error threshold and shows the count", () => {
    const { container } = renderList([
      {
        ...feed,
        consecutiveFailures: FEED_FAILURE_WARNING_THRESHOLD,
        lastError: "HTTP 503",
      },
    ]);

    const icon = container.querySelector("[data-feed-failure-icon]");
    expect(icon?.getAttribute("data-feed-failure-level")).toBe("error");
    expect(icon?.className).toContain("text-danger");
    expect(container.querySelector("[data-feed-failure-count]")?.textContent).toBe(
      String(FEED_FAILURE_WARNING_THRESHOLD),
    );
  });

  it("shows last failure and last success time inline when failing", () => {
    const { container } = renderList([
      {
        ...feed,
        consecutiveFailures: 2,
        lastErrorAt: "2026-12-04T15:30:00.000Z",
        lastSuccessAt: "2026-12-01T10:00:00.000Z",
      },
    ]);

    const meta = container.querySelector("[data-feed-health-meta]");
    expect(meta?.textContent).toContain("feeds.lastFailureAt");
    expect(meta?.textContent).toContain("feeds.lastSuccessAt");
    expect(meta?.textContent).not.toContain("2026-12-04T15:30:00.000Z");
  });

  it("opens the tooltip on hover with error, last failure/success and next retry", () => {
    const { container } = renderList([
      {
        ...feed,
        consecutiveFailures: FEED_FAILURE_WARNING_THRESHOLD,
        lastError: "getaddrinfo ENOTFOUND broken.example.com",
        lastErrorAt: "2026-12-04T15:30:00.000Z",
        lastSuccessAt: "2026-12-01T10:00:00.000Z",
        nextFetchAt: "2026-12-04T15:35:00.000Z",
      },
    ]);
    expect(screen.queryByRole("tooltip")).toBeNull();

    const button = failureButton();
    fireEvent.mouseEnter(button);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("getaddrinfo ENOTFOUND broken.example.com");
    expect(tooltip.textContent).toContain(String(FEED_FAILURE_WARNING_THRESHOLD));
    expect(tooltip.textContent).toContain("feeds.lastFailureAt");
    expect(tooltip.textContent).toContain("feeds.lastSuccessAt");
    expect(tooltip.textContent).toContain("feeds.nextRetry");
    // Times are rendered as human-readable local time, not raw ISO strings.
    expect(tooltip.textContent).not.toContain("2026-12-04T15:30:00.000Z");
    expect(button).toHaveAttribute("aria-describedby", tooltip.id);
    // Hovering the warning button must not interfere with selecting the feed.
    expect(screen.getByRole("button", { name: /View items from Blog/ })).toHaveAttribute("aria-current", "true");

    fireEvent.mouseLeave(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("reveals the tooltip on keyboard focus and hides on blur", () => {
    renderList([{ ...feed, consecutiveFailures: 5, lastError: "HTTP 503" }]);
    const button = failureButton();

    fireEvent.focus(button);
    expect(screen.getByRole("tooltip").textContent).toContain("HTTP 503");

    fireEvent.blur(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("pins the tooltip on click and lists the per-address detail", () => {
    renderList([
      {
        ...feed,
        consecutiveFailures: 2,
        lastError: "primary and mirror failed",
        lastErrorDetail: [
          { url: "https://example.com/f.xml", error: "HTTP 503", status: 503 },
          { url: "https://mirror.example.com/f.xml", error: "timeout" },
        ],
      },
    ]);
    const button = failureButton();

    fireEvent.click(button);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.getAttribute("data-feed-tooltip-pinned")).toBe("true");
    expect(tooltip.textContent).toContain("https://mirror.example.com/f.xml");
    expect(tooltip.textContent).toContain("HTTP 503");

    // Moving the pointer away does not dismiss a pinned tooltip.
    fireEvent.mouseLeave(button);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    // Clicking again, or pressing Escape, dismisses it.
    fireEvent.click(button);
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.click(button);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("truncates a long lastError to the preview length", () => {
    const longError = "x".repeat(FEED_ERROR_PREVIEW_LENGTH + 50);
    renderList([{ ...feed, consecutiveFailures: 5, lastError: longError }]);
    fireEvent.mouseEnter(failureButton());

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).not.toContain(longError);
    expect(tooltip.textContent).toContain(`${"x".repeat(FEED_ERROR_PREVIEW_LENGTH)}…`);
  });

  it("renders a failing feed without nextFetchAt or lastError gracefully", () => {
    renderList([{ ...feed, consecutiveFailures: 4, lastError: null, nextFetchAt: null }]);
    fireEvent.mouseEnter(failureButton());

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("feeds.unknownError");
    expect(tooltip.textContent).not.toContain("feeds.nextRetry");
  });
});
