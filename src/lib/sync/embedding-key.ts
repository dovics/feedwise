/**
 * Canonical cache key for a `ContentEmbedding` row.
 *
 * The same model name can mean different vector spaces on different providers
 * (`text-embedding-3-small` served by OpenAI vs. a compatible gateway), so the
 * resolved base URL is part of the key. Changing the endpoint therefore misses
 * the old cache and the item is embedded again.
 */
export function buildEmbeddingCacheKey(baseURL: string, model: string): string {
  const normalizedBaseURL = baseURL.trim().replace(/\/+$/, "");
  return `${normalizedBaseURL}|${model.trim()}`;
}
