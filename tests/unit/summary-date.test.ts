import { describe, expect, it } from "vitest";
import {
  formatSummaryDate,
  formatSummaryDateLabel,
  parseSummaryDate,
} from "@/lib/summary-date";

describe("summary-date", () => {
  it("reads the calendar day off a UTC-midnight Date", () => {
    // Prisma returns a @db.Date as UTC midnight; getDate() in a UTC+8 process
    // would still be the 5th, but in UTC-8 it would say the 4th.
    expect(formatSummaryDate(new Date("2026-12-05T00:00:00.000Z"))).toBe("2026-12-05");
  });

  it("parses YYYY-MM-DD into the UTC midnight Prisma compares against", () => {
    expect(parseSummaryDate("2026-12-05")?.toISOString()).toBe("2026-12-05T00:00:00.000Z");
  });

  it("rejects malformed and impossible dates", () => {
    expect(parseSummaryDate("2026-12-5")).toBeNull();
    expect(parseSummaryDate("2026/12/05")).toBeNull();
    expect(parseSummaryDate("2026-02-30")).toBeNull();
    expect(parseSummaryDate("not-a-date")).toBeNull();
    expect(parseSummaryDate("")).toBeNull();
  });

  it("formats a label without shifting the day across timezones", () => {
    expect(formatSummaryDateLabel("2026-12-05", "zh")).toContain("12月5日");
    expect(formatSummaryDateLabel("2026-12-05", "en")).toContain("December 5");
  });
});
