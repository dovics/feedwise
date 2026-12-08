// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { DailySummary } from "@/components/DailySummary";

// Namespace-aware so the history entry point is addressable by key.
vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (k: string) => `${namespace}.${k}`,
  useLocale: () => "zh",
}));
vi.mock("@/components/ThemeProvider", () => ({
  useThemeSettings: () => ({ settings: { fontFamily: "Georgia, serif" } }),
}));

afterEach(cleanup);

describe("DailySummary", () => {
  it("renders summary prose in the user's reading font", () => {
    const { container } = render(
      <DailySummary
        summary={{ id: "s1", date: "2026-12-01", content: "## 标题\n\n正文", language: "zh", itemCount: 2, articleMap: null }}
        loading={false}
        onRefresh={() => {}}
      />,
    );
    const body = container.querySelector("[data-summary-body]");
    expect(body).not.toBeNull();
    expect((body as HTMLElement).style.fontFamily).toContain("Georgia");
  });

  it("offers the history entry even when today has no summary", () => {
    const { container, getByText } = render(
      <DailySummary
        summary={null}
        loading={false}
        onRefresh={() => {}}
        historyHref="/summaries"
      />,
    );

    expect(getByText("summary.history")).toBeInTheDocument();
    expect(container.querySelector('a[href="/summaries"]')).not.toBeNull();
    expect(getByText("summary.browseHistory")).toBeInTheDocument();
  });

  it("says it is generating instead of 'not generated' while a request is in flight", () => {
    const { queryByText, getAllByText } = render(
      <DailySummary
        summary={null}
        loading={true}
        onRefresh={() => {}}
        historyHref="/summaries"
      />,
    );

    expect(queryByText("summary.noSummary")).toBeNull();
    expect(queryByText("summary.noSummaryHint")).toBeNull();
    expect(getAllByText("summary.generating").length).toBeGreaterThan(0);
  });

  it("does not claim the summary is missing before the probe finished", () => {
    const { queryByText } = render(
      <DailySummary
        summary={null}
        loading={false}
        onRefresh={() => {}}
        historyHref="/summaries"
        checked={false}
      />,
    );

    expect(queryByText("summary.noSummary")).toBeNull();
    expect(queryByText("summary.noSummaryHint")).toBeNull();
  });
});
