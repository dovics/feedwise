// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { WorkerStatusCard } from "@/components/WorkerStatusCard";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

afterEach(cleanup);

describe("WorkerStatusCard", () => {
  it("shows stale heartbeat as not running", () => {
    render(
      <WorkerStatusCard
        data={{
          heartbeat: "2026-01-01T00:00:00Z",
          now: new Date("2026-01-01T02:00:00Z"),
          stats: null,
          embedding: {},
          aiScores: {},
          failingFeeds: [],
        }}
      />,
    );

    expect(screen.getByText("worker.stopped")).toBeTruthy();
  });

  it("shows a recent heartbeat as running", () => {
    render(
      <WorkerStatusCard
        data={{
          heartbeat: "2026-01-01T00:00:00Z",
          now: new Date("2026-01-01T00:15:00Z"),
          stats: null,
          embedding: {},
          aiScores: {},
          failingFeeds: [],
        }}
      />,
    );

    expect(screen.getByText("worker.running")).toBeTruthy();
  });

  it("uses the configured interval for the staleness threshold", () => {
    render(
      <WorkerStatusCard
        intervalMinutes={30}
        data={{
          heartbeat: "2026-01-01T00:00:00Z",
          now: new Date("2026-01-01T00:25:00Z"),
          stats: null,
          embedding: {},
          aiScores: {},
          failingFeeds: [],
        }}
      />,
    );

    // 25 minutes is inside 2 × 30, so a 30-minute worker is still healthy.
    expect(screen.getByText("worker.running")).toBeTruthy();
  });

  it("treats a heartbeat older than twice the configured interval as stopped", () => {
    render(
      <WorkerStatusCard
        intervalMinutes={30}
        data={{
          heartbeat: "2026-01-01T00:00:00Z",
          now: new Date("2026-01-01T01:05:00Z"),
          stats: null,
          embedding: {},
          aiScores: {},
          failingFeeds: [],
        }}
      />,
    );

    expect(screen.getByText("worker.stopped")).toBeTruthy();
  });

  it("treats a missing heartbeat as stopped", () => {
    render(
      <WorkerStatusCard
        data={{
          heartbeat: null,
          now: new Date("2026-01-01T00:00:00Z"),
          stats: null,
          embedding: {},
          aiScores: {},
          failingFeeds: [],
        }}
      />,
    );

    expect(screen.getByText("worker.stopped")).toBeTruthy();
  });

  it("shows today's and the last 7 days' AI token usage", () => {
    render(
      <WorkerStatusCard
        data={{
          heartbeat: null,
          now: new Date("2026-01-01T00:00:00Z"),
          stats: null,
          embedding: {},
          aiScores: {},
          failingFeeds: [],
          aiUsage: {
            today: { calls: 8, inputTokens: 1200, outputTokens: 340 },
            last7Days: { calls: 40, inputTokens: 9000, outputTokens: 2100 },
          },
        }}
      />,
    );

    expect(screen.getByText("worker.aiUsage")).toBeTruthy();
    expect(screen.getByText("worker.aiUsageToday")).toBeTruthy();
    expect(screen.getByText("worker.aiUsageLast7Days")).toBeTruthy();
    // Both the today and 7-day numbers must be rendered.
    expect(document.body.textContent).toContain("1,200");
    expect(document.body.textContent).toContain("9,000");
  });

  it("omits the AI usage row when the API did not report it", () => {
    render(
      <WorkerStatusCard
        data={{
          heartbeat: null,
          now: new Date("2026-01-01T00:00:00Z"),
          stats: null,
          embedding: {},
          aiScores: {},
          failingFeeds: [],
        }}
      />,
    );

    expect(screen.queryByText("worker.aiUsage")).toBeNull();
  });
});
