import { normalizeVector } from "./math";

/**
 * A single personal-interest signal: an item embedding and a signed weight.
 * Positive weights pull the preference toward the item; negative weights push
 * it away.
 */
export interface PreferenceSignal {
  embedding: number[];
  weight: number;
}

/**
 * Minimum number of valid signals required before a preference vector is
 * produced. Below this the user is treated as cold-start and the vector is
 * empty.
 */
const MIN_VALID_SIGNALS = 5;

/**
 * Builds a user preference vector from weighted embedding signals.
 *
 * Each valid signal contributes `weight * embedding` to a running sum, so
 * negative weights subtract naturally. Embeddings whose dimension differs
 * from the first valid embedding are skipped, as are empty embeddings. The
 * summed vector is normalized to unit length.
 *
 * Returns `[]` when fewer than 5 valid signals exist, when no valid embedding
 * exists, or when the summed vector has zero length.
 */
export function buildPreferenceVector(
  signals: Array<PreferenceSignal>,
): number[] {
  let dimension = 0;
  let validCount = 0;
  let sum: number[] = [];

  for (const { embedding, weight } of signals) {
    if (embedding.length === 0) {
      continue;
    }
    if (validCount === 0) {
      dimension = embedding.length;
      sum = new Array<number>(dimension).fill(0);
    } else if (embedding.length !== dimension) {
      continue;
    }

    for (let i = 0; i < dimension; i += 1) {
      sum[i] += weight * embedding[i];
    }
    validCount += 1;
  }

  if (validCount < MIN_VALID_SIGNALS) {
    return [];
  }

  return normalizeVector(sum);
}
