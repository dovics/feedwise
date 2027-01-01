import { describe, expect, it } from "vitest";
import {
  MAX_FALLBACK_URLS,
  normalizeFallbackUrls,
  parseFallbackUrlsText,
} from "@/lib/feed-urls";

describe("normalizeFallbackUrls", () => {
  it("trims, drops blanks and keeps order", () => {
    expect(
      normalizeFallbackUrls("https://a.example/rss", [
        "  https://b.example/rss  ",
        "",
        "   ",
        "https://c.example/rss",
      ]),
    ).toEqual(["https://b.example/rss", "https://c.example/rss"]);
  });

  it("removes duplicates and the primary address", () => {
    expect(
      normalizeFallbackUrls("https://a.example/rss", [
        "https://b.example/rss",
        "https://a.example/rss",
        "https://b.example/rss",
      ]),
    ).toEqual(["https://b.example/rss"]);
  });

  it("returns an empty list for null/undefined", () => {
    expect(normalizeFallbackUrls("https://a.example/rss", null)).toEqual([]);
    expect(normalizeFallbackUrls("https://a.example/rss", undefined)).toEqual([]);
  });

  it("caps the list at MAX_FALLBACK_URLS", () => {
    const many = Array.from({ length: MAX_FALLBACK_URLS + 3 }, (_, i) => `https://f${i}.example/rss`);
    const result = normalizeFallbackUrls("https://a.example/rss", many);
    expect(result).toHaveLength(MAX_FALLBACK_URLS);
    expect(result[0]).toBe("https://f0.example/rss");
  });
});

describe("parseFallbackUrlsText", () => {
  it("splits lines and commas and trims", () => {
    expect(parseFallbackUrlsText("https://b.example\n https://c.example , https://d.example\n")).toEqual([
      "https://b.example",
      "https://c.example",
      "https://d.example",
    ]);
  });
});
