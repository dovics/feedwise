// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FeedHealthPanel } from "@/components/FeedHealthPanel";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

afterEach(cleanup);

const baseFeed = {
  id: "f1",
  url: "https://primary.example.com/feed.xml",
  fallbackUrls: ["https://mirror.example.com/feed.xml"],
};

describe("FeedHealthPanel", () => {
  it("shows a healthy badge, timestamps, primary success address and fallbacks", () => {
    const { container } = render(
      <FeedHealthPanel
        feed={{
          ...baseFeed,
          consecutiveFailures: 0,
          lastSuccessAt: "2026-01-01T10:00:00.000Z",
          lastAttemptAt: "2026-01-01T10:05:00.000Z",
          lastSuccessUrl: "https://primary.example.com/feed.xml",
          nextFetchAt: "2026-01-01T10:15:00.000Z",
        }}
      />,
    );

    expect(container.querySelector("[data-feed-health]")?.getAttribute("data-feed-health")).toBe("ok");
    expect(screen.getByText("badgeOk")).toBeInTheDocument();
    expect(container.querySelector("[data-feed-last-success]")?.textContent).toContain("lastSuccess");
    expect(container.querySelector("[data-feed-last-attempt]")?.textContent).toContain("lastAttempt");
    expect(container.querySelector("[data-feed-success-address]")?.textContent).toContain(
      "lastSuccessUrlPrimary",
    );
    expect(container.querySelector("[data-feed-fallbacks]")?.textContent).toContain(
      "https://mirror.example.com/feed.xml",
    );
    expect(container.querySelector("[data-feed-next-fetch]")?.textContent).toContain("nextFetch");
  });

  it("distinguishes a fallback success address and the retry label when failing", () => {
    const { container } = render(
      <FeedHealthPanel
        feed={{
          ...baseFeed,
          fallbackUrls: [
            "https://mirror.example.com/feed.xml",
            "https://mirror2.example.com/feed.xml",
          ],
          consecutiveFailures: 1,
          lastSuccessAt: "2026-01-01T10:00:00.000Z",
          lastSuccessUrl: "https://mirror2.example.com/feed.xml",
          nextFetchAt: "2026-01-01T10:15:00.000Z",
        }}
      />,
    );

    expect(screen.getByText(/badgeWarning/)).toBeInTheDocument();
    expect(container.querySelector("[data-feed-success-address]")?.textContent).toContain(
      "lastSuccessUrlFallback",
    );
    expect(container.querySelector("[data-feed-success-address]")?.textContent).toContain('"index":2');
    expect(container.querySelector("[data-feed-next-fetch]")?.textContent).toContain("nextRetry");
  });

  it("keeps the last failure time visible after a recovery", () => {
    const { container } = render(
      <FeedHealthPanel
        feed={{
          ...baseFeed,
          consecutiveFailures: 0,
          lastSuccessAt: "2026-01-02T10:00:00.000Z",
          lastErrorAt: "2026-01-01T10:00:00.000Z",
        }}
      />,
    );

    expect(container.querySelector("[data-feed-health]")?.getAttribute("data-feed-health")).toBe("ok");
    expect(container.querySelector("[data-feed-last-failure]")?.textContent).toContain("lastFailure");
  });

  it("expands the last error to the full text and per-address detail", () => {
    const longError = `primary failed; ${"x".repeat(120)}`;
    const { container } = render(
      <FeedHealthPanel
        feed={{
          ...baseFeed,
          consecutiveFailures: 2,
          lastError: longError,
          lastErrorAt: "2026-01-01T10:00:00.000Z",
          lastErrorDetail: [
            { url: "https://primary.example.com/feed.xml", error: "HTTP 503", status: 503 },
            { url: "https://mirror.example.com/feed.xml", error: "timeout" },
          ],
        }}
      />,
    );

    expect(container.querySelector("[data-feed-error-detail]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "expandError" }));

    const detail = container.querySelector("[data-feed-error-detail]");
    expect(detail).not.toBeNull();
    expect(detail?.textContent).toContain(longError);
    expect(detail?.textContent).toContain("HTTP 503");
    expect(detail?.textContent).toContain("https://mirror.example.com/feed.xml");
    expect(detail?.textContent).toContain("timeout");
  });

  it("runs the read-only check and shows per-candidate results with duration", async () => {
    const checkFeed = vi.fn(async () => ({
      results: [
        {
          url: "https://primary.example.com/feed.xml",
          ok: false,
          status: 403,
          error: "Feed request failed with status 403",
          durationMs: 120,
        },
        {
          url: "https://mirror.example.com/feed.xml",
          ok: true,
          status: 200,
          durationMs: 1350,
          itemCount: 12,
        },
      ],
    }));
    const { container } = render(
      <FeedHealthPanel
        feed={{ ...baseFeed, consecutiveFailures: 2, lastError: "boom" }}
        checkFeed={checkFeed}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /check/ }));

    await waitFor(() => expect(checkFeed).toHaveBeenCalledWith("f1"));
    const results = container.querySelectorAll("[data-check-candidate]");
    expect(results).toHaveLength(2);
    expect(results[0].getAttribute("data-check-ok")).toBe("false");
    expect(results[0].textContent).toContain("403");
    expect(results[0].textContent).toContain("120 ms");
    expect(results[1].getAttribute("data-check-ok")).toBe("true");
    expect(results[1].textContent).toContain("1.35 s");
    expect(results[1].textContent).toContain("12");
  });

  it("surfaces a failed check request", async () => {
    const checkFeed = vi.fn(async () => {
      throw new Error("network down");
    });
    render(
      <FeedHealthPanel
        feed={{ ...baseFeed, consecutiveFailures: 1 }}
        checkFeed={checkFeed}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /check/ }));
    await waitFor(() =>
      expect(screen.getByText(/checkNetworkError/)).toHaveTextContent("network down"),
    );
  });
});
