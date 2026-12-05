// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ReaderContent } from "@/components/ReaderContent";
import { DEFAULT_READING_SETTINGS } from "@/types/reader";

afterEach(cleanup);

const baseProps = {
  title: "An article",
  link: "https://example.com/a",
  feedTitle: "Example Feed",
  pubDate: "2026-01-02T00:00:00Z",
  settings: { ...DEFAULT_READING_SETTINGS, fontSize: 18, lineHeight: 1.9 },
};

// `ReaderContent` formats dates through next-intl so they follow the locale.
// jsdom has no NextIntlClientProvider, so the formatter is stubbed with a
// deterministic, locale-tagged output.
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${JSON.stringify(values)})` : key,
  useFormatter: () => ({
    dateTime: (date: Date) => `formatted:${date.toISOString()}`,
  }),
}));

/**
 * `html` arrives already sanitized (the API builds it server-side). These tests
 * cover the component's own job: injecting that markup verbatim inside the
 * styled container, not escaping it and not re-styling its nodes.
 */
describe("ReaderContent", () => {
  it("renders the trusted article markup as HTML rather than escaped text", () => {
    const { container } = render(
      <ReaderContent
        {...baseProps}
        html="<p>Fetched <strong>body</strong></p><ul><li>one</li></ul><pre><code>const x = 1;</code></pre>"
      />,
    );

    expect(container.querySelector("strong")).not.toBeNull();
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.querySelector("pre code")?.textContent).toBe("const x = 1;");
  });

  it("keeps the reading typography on the prose container", () => {
    const { container } = render(
      <ReaderContent {...baseProps} html="<p>text</p>" />,
    );

    const article = container.querySelector("article");
    expect(article).toHaveStyle({ color: baseProps.settings.textColor });

    // The reading styles live on the prose container (the body text), not the
    // article shell: that is the element whose typography must not be
    // overridden by inline styles inside the article markup.
    const body = article?.querySelector<HTMLElement>(".reader-body");
    expect(body?.style.fontSize).toBe("18px");
    expect(body?.style.lineHeight).toBe("1.9");
  });

  it("renders nothing in the body when the html is empty", () => {
    const { container } = render(<ReaderContent {...baseProps} html="" />);

    expect(container.querySelector("article")).not.toBeNull();
    expect(container.querySelector(".reader-body")?.textContent).toBe("");
  });

  it("renders the link back to the source site", () => {
    const { container } = render(
      <ReaderContent {...baseProps} html="<p>x</p>" />,
    );

    expect(container.querySelector('a[href="https://example.com/a"]')).not.toBeNull();
  });

  it("paints the nav controls in the reading theme's text color", () => {
    // The article shell sets its own background, so theme-colored buttons
    // would be invisible on a light palette.
    const navigation = {
      prevId: "a",
      nextId: "b",
      loading: false,
      onPrevious: () => {},
      onNext: () => {},
    };
    const { container } = render(
      <ReaderContent {...baseProps} html="<p>x</p>" navigation={navigation} />,
    );

    const next = container.querySelector<HTMLElement>('[data-reader-nav="next"]');
    expect(next).not.toBeNull();
    expect(next).toHaveStyle({ color: baseProps.settings.textColor });
  });

  it("omits the navigation entirely when no list context was resolved", () => {
    const { container } = render(<ReaderContent {...baseProps} html="<p>x</p>" />);
    expect(container.querySelector("[data-reader-nav]")).toBeNull();
  });

  it("omits the source link when the item has none", () => {
    const { container } = render(
      <ReaderContent {...baseProps} link={null} html="<p>x</p>" />,
    );

    expect(container.querySelector('a[target="_blank"]')).toBeNull();
  });
});
