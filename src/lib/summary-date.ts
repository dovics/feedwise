/**
 * `DailySummary.date` is a `@db.Date` column, which Prisma hands back as a
 * Date at UTC midnight. The calendar date is therefore its UTC component:
 * `getFullYear()`/`getDate()` would shift the day by one for any zone west of
 * UTC. Everything that converts between a stored date and the `YYYY-MM-DD`
 * the API uses goes through here.
 */
export function formatSummaryDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Parse a `YYYY-MM-DD` string into the UTC-midnight Date Prisma compares
 * against. Returns null for anything that is not a real calendar day, so the
 * route can answer 400 instead of silently querying the wrong date.
 */
export function parseSummaryDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  // JS rolls impossible days over (2026-02-31 becomes March 3), so a
  // round-trip mismatch is the only reliable way to reject them.
  return formatSummaryDate(date) === value ? date : null;
}

/** Human-readable date for the summary headers, in the user's locale. */
export function formatSummaryDateLabel(value: string, locale: string): string {
  const date = parseSummaryDate(value) ?? new Date(value);
  return date.toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}
