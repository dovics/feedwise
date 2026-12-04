import { prisma } from "@/lib/prisma";

/**
 * Re-queues every `SKIPPED` embedding.
 *
 * `SKIPPED` means the endpoint rejected the request as unsupported (4xx) or
 * the attempt budget was exhausted, so the queue never retries it. After the
 * operator fixes `EMBEDDING_BASE_URL` / `EMBEDDING_API_KEY` / `EMBEDDING_MODEL`
 * those rows would otherwise stay vector-less forever. Resetting to `PENDING`
 * with a clean attempt counter lets the next cycle pick them up.
 *
 * Returns the number of items reset.
 */
export async function resetSkippedEmbeddings(): Promise<number> {
  const { count } = await prisma.item.updateMany({
    where: { embeddingStatus: "SKIPPED" },
    data: { embeddingStatus: "PENDING", embeddingAttempts: 0 },
  });
  return count;
}
