// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

import { WorkerStatusBanner } from "@/components/WorkerStatusBanner";

const DISMISSED_KEY = "feedwise_worker_alert_dismissed";

function stubFetch(body: unknown, { status = 200 } = {}) {
  const fetchMock = vi.fn(async () =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WorkerStatusBanner", () => {
  it("shows the hours-stopped message and an admin link when the worker is stale", async () => {
    stubFetch({
      enabled: true,
      stale: true,
      heartbeat: "2026-12-04T08:00:00Z",
      staleForMs: 3 * 3_600_000 + 30 * 60_000,
    });

    render(<WorkerStatusBanner />);

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("stoppedHours"),
    );
    // The count is passed through next-intl; with a key-echo mock it is absent,
    // so assert the admin link separately.
    expect(screen.getByRole("link")).toHaveAttribute("href", "/admin");
  });

  it("uses the minutes message for a stall under an hour", async () => {
    stubFetch({
      enabled: true,
      stale: true,
      heartbeat: "2026-12-04T07:40:00Z",
      staleForMs: 25 * 60_000,
    });

    render(<WorkerStatusBanner />);

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("stoppedMinutes"),
    );
  });

  it("explains that the worker never ran when there is no heartbeat", async () => {
    stubFetch({ enabled: true, stale: true, heartbeat: null, staleForMs: null });

    render(<WorkerStatusBanner />);

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("neverRan"),
    );
  });

  it("stays hidden when the worker is healthy", async () => {
    stubFetch({ enabled: true, stale: false, heartbeat: "2026-12-04T11:59:00Z", staleForMs: null });

    const { container } = render(<WorkerStatusBanner />);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container).toBeEmptyDOMElement();
  });

  it("stays hidden when the worker is disabled", async () => {
    stubFetch({ enabled: false, stale: false, heartbeat: null, staleForMs: null });

    const { container } = render(<WorkerStatusBanner />);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container).toBeEmptyDOMElement();
  });

  it("stays hidden when the probe fails", async () => {
    stubFetch({ error: "Failed to evaluate worker health" }, { status: 500 });

    const { container } = render(<WorkerStatusBanner />);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container).toBeEmptyDOMElement();
  });

  it("hides after dismissal and remembers the dismissed heartbeat", async () => {
    stubFetch({
      enabled: true,
      stale: true,
      heartbeat: "2026-12-04T08:00:00Z",
      staleForMs: 3 * 3_600_000,
    });

    render(<WorkerStatusBanner />);
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "dismiss" }));

    expect(screen.queryByRole("status")).toBeNull();
    expect(sessionStorage.getItem(DISMISSED_KEY)).toBe("2026-12-04T08:00:00Z");
  });

  it("does not re-show for the heartbeat it was dismissed against", async () => {
    sessionStorage.setItem(DISMISSED_KEY, "2026-12-04T08:00:00Z");
    stubFetch({
      enabled: true,
      stale: true,
      heartbeat: "2026-12-04T08:00:00Z",
      staleForMs: 3 * 3_600_000,
    });

    const { container } = render(<WorkerStatusBanner />);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container).toBeEmptyDOMElement();
  });

  it("warns again when the worker recovers and later stalls with a new heartbeat", async () => {
    sessionStorage.setItem(DISMISSED_KEY, "2026-12-04T08:00:00Z");
    stubFetch({
      enabled: true,
      stale: true,
      heartbeat: "2026-12-05T08:00:00Z",
      staleForMs: 3 * 3_600_000,
    });

    render(<WorkerStatusBanner />);

    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
  });

  it("clears itself once a later probe reports the worker healthy", async () => {
    const responses = [
      { enabled: true, stale: true, heartbeat: "2026-12-04T08:00:00Z", staleForMs: 3 * 3_600_000 },
      { enabled: true, stale: false, heartbeat: "2026-12-04T12:00:00Z", staleForMs: null },
    ];
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(responses.shift()), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkerStatusBanner />);
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());

    // The tab returning to the foreground re-probes immediately.
    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
