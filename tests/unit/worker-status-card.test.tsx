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
});
