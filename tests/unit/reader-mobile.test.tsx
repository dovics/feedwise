// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ReaderContent } from "@/components/ReaderContent";
import { DEFAULT_READING_SETTINGS } from "@/types/reader";

afterEach(cleanup);

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useFormatter: () => ({ dateTime: () => "date" }),
}));

const baseProps = {
  title: "An article",
  link: "https://example.com/a",
  feedTitle: "Example Feed",
  pubDate: "2026-01-02T00:00:00Z",
  settings: { ...DEFAULT_READING_SETTINGS, fontSize: 21, lineHeight: 1.7 },
};

describe("ReaderContent on small screens", () => {
  it("is full-width on phones and only constrains itself from sm upwards", () => {
    const { container } = render(<ReaderContent {...baseProps} html="<p>x</p>" />);
    const article = container.querySelector("article") as HTMLElement;

    expect(article.className).toContain("max-w-full");
    expect(article.className).toContain("sm:max-w-2xl");
    expect(article.className).toContain("lg:max-w-4xl");
    // The old unconditional cap must be gone: at 375px it forced 96px side
    // gutters, which is a third of the viewport.
    expect(article.className.split(/\s+/)).not.toContain("max-w-4xl");
  });

  it("reserves the home-indicator area at the bottom of the page", () => {
    const { container } = render(<ReaderContent {...baseProps} html="<p>x</p>" />);
    const article = container.querySelector("article") as HTMLElement;

    // `env(safe-area-inset-bottom)` only resolves when the layout opted into
    // `viewport-fit=cover` (see app/layout.tsx), and must sit on top of the
    // normal padding so it never shrinks the article's own spacing.
    expect(article.style.paddingBottom).toContain("env(safe-area-inset-bottom)");
  });

  it("keeps the reader's font size on the body at narrow widths", () => {
    const { container } = render(<ReaderContent {...baseProps} html="<p>x</p>" />);
    const body = container.querySelector(".reader-body") as HTMLElement;

    // Inline style wins over the Tailwind utilities; this pins the value that
    // the settings panel wrote so a responsive text-size utility cannot beat it.
    expect(body.style.fontSize).toBe("21px");
  });
});
