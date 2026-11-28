import { createHash } from "node:crypto";

/**
 * Removes HTML tags, collapses all whitespace runs (including newlines) into a
 * single space, trims, and lowercases. Shared by title and description before
 * joining.
 */
function normalizePart(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Builds the canonical text used for content hashing: normalized title and
 * description joined by a newline. Empty parts are dropped so blank
 * descriptions never leave a trailing newline. Never throws for empty input.
 */
export function normalizeContent(
  title: string,
  description?: string | null,
): string {
  const parts: string[] = [];

  const normalizedTitle = normalizePart(title ?? "");
  if (normalizedTitle !== "") {
    parts.push(normalizedTitle);
  }

  const normalizedDescription = normalizePart(description ?? "");
  if (normalizedDescription !== "") {
    parts.push(normalizedDescription);
  }

  return parts.join("\n");
}

/**
 * Stable SHA-256 hex digest of the normalized content. Used to share embedding
 * and AI scores across duplicate articles and as a dedup fallback.
 */
export function hashContent(
  title: string,
  description?: string | null,
): string {
  return createHash("sha256")
    .update(normalizeContent(title, description))
    .digest("hex");
}

export interface DedupKeyInput {
  guid?: string | null;
  id?: string | null;
  link?: string | null;
  title: string;
  pubDate?: Date | null;
}

/**
 * Chooses the per-feed dedup key: `guid`, then `id`, then `link`. When none is
 * present, falls back to `hash:` plus the content hash of the title and the
 * publication date (ISO string, or empty when missing/invalid).
 */
export function pickDedupKey(item: DedupKeyInput): string {
  const identifier = item.guid || item.id || item.link;
  if (identifier) {
    return identifier;
  }

  const pubDate = item.pubDate;
  const publishedAt =
    pubDate instanceof Date && !Number.isNaN(pubDate.getTime())
      ? pubDate.toISOString()
      : "";

  return `hash:${hashContent(item.title, publishedAt)}`;
}
