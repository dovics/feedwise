// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
  useLocale: () => "zh",
}));
vi.mock("@/components/ThemeProvider", () => ({
  useThemeSettings: () => ({ settings: { fontFamily: "Georgia, serif" } }),
}));

import { SummaryContent } from "@/components/DailySummary";

afterEach(cleanup);

describe("SummaryContent", () => {
  it("turns a [1] citation into a link using articleMap", () => {
    const { container } = render(
      <SummaryContent
        content="第一条要点，见 [1]。"
        articleMap={{ 1: "https://example.com/a" }}
      />,
    );

    const link = container.querySelector("a");
    expect(link).not.toBeNull();
    expect(link).toHaveTextContent("[1]");
    expect(link).toHaveAttribute("href", "https://example.com/a");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("leaves a citation as text when articleMap has no entry for it", () => {
    const { container } = render(
      <SummaryContent content="见 [2]。" articleMap={{ 1: "https://example.com/a" }} />,
    );

    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("[2]");
  });

  it("renders list items and links citations inside emphasized text", () => {
    const { container } = render(
      <SummaryContent
        content={"## 标题\n\n- 列表项 [1]\n- 另一项\n\n**重点 [2]**"}
        articleMap={{ 1: "https://example.com/1", 2: "https://example.com/2" }}
      />,
    );

    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.querySelectorAll("a")).toHaveLength(2);
    expect(container.querySelector('a[href="https://example.com/2"]')).not.toBeNull();
  });

  it("applies the reading font to the body wrapper", () => {
    const { container } = render(
      <SummaryContent content="正文" fontFamily="Georgia, serif" />,
    );
    const body = container.querySelector("[data-summary-body]") as HTMLElement;
    expect(body.style.fontFamily).toContain("Georgia");
  });
});
