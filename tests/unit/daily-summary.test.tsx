// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { DailySummary } from "@/components/DailySummary";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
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
});
