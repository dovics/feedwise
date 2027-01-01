import { describe, expect, it } from "vitest";
import {
  FEED_FAILURE_ERROR_THRESHOLD,
  formatDurationMs,
  getFeedHealth,
  parseErrorDetail,
  resolveSuccessAddress,
} from "@/lib/feed-health";

describe("getFeedHealth", () => {
  it("classifies healthy, warning and error by failure count", () => {
    expect(
      getFeedHealth({ consecutiveFailures: 0, lastSuccessAt: "2026-01-01T00:00:00Z" }).level,
    ).toBe("ok");

    const warning = getFeedHealth({
      consecutiveFailures: 1,
      lastSuccessAt: "2026-01-01T00:00:00Z",
      lastError: "boom",
    });
    expect(warning.level).toBe("warning");
    expect(warning.failing).toBe(true);

    const error = getFeedHealth({
      consecutiveFailures: FEED_FAILURE_ERROR_THRESHOLD,
      lastSuccessAt: "2026-01-01T00:00:00Z",
    });
    expect(error.level).toBe("error");
    expect(error.failing).toBe(true);
  });

  it("reports never-succeeded feeds distinctly from healthy ones", () => {
    const fresh = getFeedHealth({ consecutiveFailures: 0 });
    expect(fresh.level).toBe("never");
    expect(fresh.neverSucceeded).toBe(true);
    expect(fresh.attempted).toBe(false);
    expect(fresh.failing).toBe(false);

    const attempted = getFeedHealth({ consecutiveFailures: 0, lastAttemptAt: "2026-01-01T00:00:00Z" });
    expect(attempted.attempted).toBe(true);
  });

  it("keeps error history visible after recovery", () => {
    const recovered = getFeedHealth({
      consecutiveFailures: 0,
      lastSuccessAt: "2026-01-02T00:00:00Z",
      lastErrorAt: "2026-01-01T00:00:00Z",
    });
    expect(recovered.level).toBe("ok");
    expect(recovered.hasErrorHistory).toBe(true);
  });
});

describe("resolveSuccessAddress", () => {
  it("distinguishes primary, fallback index and unknown URLs", () => {
    expect(
      resolveSuccessAddress({
        url: "https://a.example/rss",
        fallbackUrls: ["https://b.example/rss"],
        lastSuccessUrl: "https://a.example/rss",
      }),
    ).toEqual({ kind: "primary", url: "https://a.example/rss" });

    expect(
      resolveSuccessAddress({
        url: "https://a.example/rss",
        fallbackUrls: ["https://b.example/rss", "https://c.example/rss"],
        lastSuccessUrl: "https://c.example/rss",
      }),
    ).toEqual({ kind: "fallback", url: "https://c.example/rss", index: 1 });

    expect(
      resolveSuccessAddress({
        url: "https://a.example/rss",
        fallbackUrls: [],
        lastSuccessUrl: "https://old.example/rss",
      }),
    ).toEqual({ kind: "other", url: "https://old.example/rss" });

    expect(resolveSuccessAddress({ url: "https://a.example/rss", lastSuccessUrl: null })).toBeNull();
  });
});

describe("parseErrorDetail", () => {
  it("keeps well-formed entries and drops malformed ones", () => {
    expect(
      parseErrorDetail([
        { url: "https://a.example/rss", error: "HTTP 503", status: 503 },
        { url: "https://b.example/rss", error: "timeout" },
        { url: "", error: "" },
        null,
        "nope",
        { url: 1, error: false },
      ]),
    ).toEqual([
      { url: "https://a.example/rss", error: "HTTP 503", status: 503 },
      { url: "https://b.example/rss", error: "timeout" },
    ]);
  });

  it("returns an empty list for non-array values", () => {
    expect(parseErrorDetail(null)).toEqual([]);
    expect(parseErrorDetail(undefined)).toEqual([]);
    expect(parseErrorDetail({ url: "x", error: "y" })).toEqual([]);
  });
});

describe("formatDurationMs", () => {
  it("formats milliseconds and seconds", () => {
    expect(formatDurationMs(120)).toBe("120 ms");
    expect(formatDurationMs(1500)).toBe("1.50 s");
    expect(formatDurationMs(Number.NaN)).toBe("");
  });
});
