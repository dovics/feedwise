import { embeddingUsage } from "@/lib/usage/extract";
import { recordAiUsage } from "@/lib/usage/record";

export interface EmbedTextsOptions {
  baseURL: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
}

/** Non-2xx response from the embeddings endpoint. Carries the HTTP status. */
export class EmbeddingApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "EmbeddingApiError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Requests embeddings for `texts` from an OpenAI-compatible `/embeddings`
 * endpoint. The response is validated defensively: it must contain exactly one
 * finite-number vector per input. Vectors are returned in input order, using
 * the response `index` when present.
 */
export async function embedTexts(
  texts: string[],
  options: EmbedTextsOptions,
): Promise<number[][]> {
  if (texts.length === 0) {
    return [];
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const baseURL = options.baseURL.replace(/\/+$/, "");
  const response = await fetchImpl(`${baseURL}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${options.apiKey}`,
    },
    body: JSON.stringify({ model: options.model, input: texts }),
  });

  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.text()).slice(0, 500);
    } catch {
      // The status alone is enough when the body cannot be read.
    }
    throw new EmbeddingApiError(
      `Embedding request failed with status ${response.status}${
        detail ? `: ${detail}` : ""
      }`,
      response.status,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Embedding response was not valid JSON");
  }

  // The upstream billed this request, so record it even if the shape below is
  // rejected and the batch is retried.
  await recordAiUsage({
    kind: "EMBEDDING",
    model: options.model,
    ...embeddingUsage(payload),
  });

  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error("Embedding response is missing a data array");
  }

  const rows = payload.data;
  if (rows.length !== texts.length) {
    throw new Error(
      `Embedding response returned ${rows.length} vectors for ${texts.length} inputs`,
    );
  }

  const ordered: Array<number[] | undefined> = new Array(texts.length);
  for (let position = 0; position < rows.length; position += 1) {
    const row = rows[position];
    if (!isRecord(row) || !Array.isArray(row.embedding)) {
      throw new Error("Embedding response row is missing an embedding array");
    }

    const embedding = row.embedding;
    if (embedding.length === 0) {
      throw new Error("Embedding response contains an empty vector");
    }
    for (const value of embedding) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error("Embedding response contains a non-numeric value");
      }
    }

    const index =
      typeof row.index === "number" && Number.isInteger(row.index)
        ? row.index
        : position;
    if (index < 0 || index >= texts.length || ordered[index] !== undefined) {
      throw new Error("Embedding response contains an invalid index");
    }
    ordered[index] = embedding as number[];
  }

  const vectors = ordered.filter(
    (value): value is number[] => value !== undefined,
  );
  if (vectors.length !== texts.length) {
    throw new Error("Embedding response is missing one or more vectors");
  }

  return vectors;
}
