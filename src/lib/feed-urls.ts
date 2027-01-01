export const MAX_FALLBACK_URLS = 10;

/**
 * Cleans a user-supplied fallback URL list: trims whitespace, drops empty
 * entries, removes duplicates and entries equal to the primary address, and
 * caps the list at {@link MAX_FALLBACK_URLS}. Order is preserved.
 */
export function normalizeFallbackUrls(
  primaryUrl: string,
  fallbacks: readonly string[] | null | undefined,
): string[] {
  if (!fallbacks) {
    return [];
  }

  const primary = primaryUrl.trim();
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of fallbacks) {
    if (typeof raw !== "string") {
      continue;
    }
    const url = raw.trim();
    if (url === "" || url === primary || seen.has(url)) {
      continue;
    }
    seen.add(url);
    result.push(url);
    if (result.length >= MAX_FALLBACK_URLS) {
      break;
    }
  }

  return result;
}

/** Parses a textarea value (one URL per line, commas tolerated). */
export function parseFallbackUrlsText(text: string): string[] {
  return text
    .split(/[\n,，]/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
