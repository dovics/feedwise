import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");
const CSS_FILE = path.join(root, "src/app/globals.css");

/**
 * `ReaderContent` writes sanitized article HTML, so element spacing cannot come
 * from per-node classes the way it did when only plain paragraphs existed.
 * These rules are the only thing restoring paragraph rhythm, list markers and
 * code blocks; losing them would render the article as one wall of text.
 */
describe("reader article body styles", () => {
  const css = fs.readFileSync(CSS_FILE, "utf8");

  it("scopes article styles to .reader-body", () => {
    expect(css).toContain(".reader-body");
  });

  it.each([
    // Paragraphs get their gap from the `.reader-body > * + *` rhythm rule.
    ["paragraph rhythm", /\.reader-body > \* \+ \*/],
    ["list rhythm", /\.reader-body (ul|ol)\b/],
    ["blockquote", /\.reader-body blockquote\b/],
    ["preformatted blocks", /\.reader-body pre\b/],
    ["images", /\.reader-body img\b/],
    ["tables", /\.reader-body table\b/],
    ["headings", /\.reader-body h[1-6]\b/],
    ["links", /\.reader-body a\b/],
  ])("styles %s", (_label, pattern) => {
    expect(css).toMatch(pattern);
  });

  it("lets the container's reading typography win over article nodes", () => {
    // Font size / line height / family must not be set by these rules, or the
    // reader settings (inline on the container) would be overridden.
    const block = css.slice(css.indexOf(".reader-body"));
    const declarations = block
      .split("}")[0]
      .concat(block);
    expect(declarations).not.toMatch(/\.reader-body\s*\{[^}]*font-size/);
  });

  it("does not zero the margin of tags that rely on the block rhythm", () => {
    // `.reader-body p { margin: 0 }` out-specifies `.reader-body > * + *`, so
    // every paragraph gap collapses and the article reads as one block.
    expect(css).not.toMatch(/\.reader-body p\s*\{[^}]*margin:\s*0\b/);
    expect(css).not.toMatch(/\.reader-body (ul|ol|pre|blockquote|figure|table|hr)\s*\{[^}]*margin:\s*0\b/);
  });
});
