export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Exponential freshness decay with the given half-life. An age of 0 (or any
 * non-positive age) is fully fresh; each half-life halves the score.
 */
export function decay(ageDays: number, halfLifeDays: number): number {
  if (ageDays <= 0) {
    return 1;
  }
  if (halfLifeDays <= 0) {
    return 0;
  }
  return 0.5 ** (ageDays / halfLifeDays);
}

/**
 * Cosine similarity of two equally sized vectors. Returns 0 for mismatched
 * dimensions, empty vectors, or zero-length vectors.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  if (normA === 0 || normB === 0) {
    return 0;
  }

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Scales a vector to unit length. Zero vectors and empty vectors return an
 * empty array so callers can detect "no embedding".
 */
export function normalizeVector(v: number[]): number[] {
  const norm = Math.sqrt(v.reduce((sum, value) => sum + value * value, 0));
  if (norm === 0) {
    return [];
  }
  return v.map((value) => value / norm);
}

/**
 * Squashes an unbounded sum into [-1, 1]; `scale` controls how quickly the
 * result saturates.
 */
export function tanhSquash(sum: number, scale: number): number {
  return Math.tanh(sum / scale);
}
