import { describe, expect, it } from "vitest";
import {
  hashContent,
  normalizeContent,
  pickDedupKey,
} from "@/lib/scoring/content";

describe("normalizeContent", () => {
  it("normalizes whitespace and strips HTML", () => {
    expect(normalizeContent("  Hello <b>World</b>  ", "a\n\nb")).toBe(
      "hello world\na b",
    );
  });

  it("handles missing description", () => {
    expect(normalizeContent("  Title  ")).toBe("title");
    expect(normalizeContent("Title", null)).toBe("title");
  });

  it("drops empty parts instead of leaving stray newlines", () => {
    expect(normalizeContent("", "Body")).toBe("body");
    expect(normalizeContent("Title", "   ")).toBe("title");
    expect(normalizeContent("", null)).toBe("");
  });
});

describe("hashContent", () => {
  it("hashes identical content identically", () => {
    expect(hashContent("A", "B")).toBe(hashContent("a ", " b"));
  });

  it("returns a sha256 hex digest", () => {
    expect(hashContent("A", "B")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("handles empty title and description without throwing", () => {
    expect(() => hashContent("", null)).not.toThrow();
    expect(hashContent("", null)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes when the content changes", () => {
    expect(hashContent("A", "B")).not.toBe(hashContent("A", "C"));
  });
});

describe("pickDedupKey", () => {
  it("picks guid before id before link before hash", () => {
    expect(pickDedupKey({ guid: "g", id: "i", link: "l", title: "t" })).toBe(
      "g",
    );
    expect(pickDedupKey({ id: "i", link: "l", title: "t" })).toBe("i");
    expect(pickDedupKey({ link: "l", title: "t" })).toBe("l");
    expect(
      pickDedupKey({ title: "t", pubDate: new Date("2026-01-01") }),
    ).toMatch(/^hash:/);
  });

  it("ignores empty identifier fields", () => {
    expect(pickDedupKey({ guid: "", id: "", link: "", title: "t" })).toMatch(
      /^hash:/,
    );
  });

  it("handles empty title and description without throwing", () => {
    expect(pickDedupKey({ title: "", pubDate: null })).toMatch(/^hash:/);
  });

  it("uses pubDate in the fallback hash", () => {
    const first = pickDedupKey({
      title: "t",
      pubDate: new Date("2026-01-01T00:00:00Z"),
    });
    const second = pickDedupKey({
      title: "t",
      pubDate: new Date("2026-01-02T00:00:00Z"),
    });
    expect(first).not.toBe(second);
  });
});
