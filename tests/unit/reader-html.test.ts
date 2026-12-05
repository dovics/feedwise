import { describe, expect, it } from "vitest";
import { buildReaderHtml, buildTeaserHtml } from "@/lib/reader-html";

describe("buildReaderHtml", () => {
  it("prefers the fetched body over the description", () => {
    const html = buildReaderHtml({
      content: "<p>fetched body</p>",
      description: "<p>feed teaser</p>",
      link: "https://example.com/a",
    });

    expect(html).toBe("<p>fetched body</p>");
  });

  it("falls back to the description when no body was fetched", () => {
    const html = buildReaderHtml({
      content: null,
      description: "<p>feed teaser</p>",
      link: "https://example.com/a",
    });

    expect(html).toBe("<p>feed teaser</p>");
  });

  it("treats a body that is empty once sanitized as missing", () => {
    const html = buildReaderHtml({
      content: "<p>   </p>",
      description: "<p>feed teaser</p>",
      link: "https://example.com/a",
    });

    expect(html).toBe("<p>feed teaser</p>");
  });

  it("keeps a body made only of an image", () => {
    const html = buildReaderHtml({
      content: '<p> </p><img src="https://cdn.example.com/a.png">',
      description: "<p>feed teaser</p>",
      link: "https://example.com/a",
    });

    expect(html).toContain("<img");
    expect(html).not.toContain("feed teaser");
  });

  it("sanitizes a stored body and resolves relative URLs against the link", () => {
    const html = buildReaderHtml({
      content: '<p>body <a href="/next">next</a></p><script>bad()</script>',
      description: null,
      link: "https://example.com/a/b",
    });

    expect(html).toContain('href="https://example.com/next"');
    expect(html).not.toContain("<script");
  });

  it("returns an empty string when both fields are absent", () => {
    expect(buildReaderHtml({ content: null, description: null, link: null })).toBe("");
  });
});

describe("buildTeaserHtml", () => {
  it("sanitizes the description for the list cache", () => {
    const html = buildTeaserHtml({
      description: '<p>teaser <img src="/rel.png" onerror="x()"></p><script>bad()</script>',
      link: "https://example.com/a",
    });

    expect(html).toContain("teaser");
    expect(html).toContain('src="https://example.com/rel.png"');
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("<script");
  });

  it("returns an empty string for a missing description", () => {
    expect(buildTeaserHtml({ description: null, link: "https://example.com" })).toBe("");
  });
});
