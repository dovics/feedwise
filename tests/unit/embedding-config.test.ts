import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  getEmbeddingCacheKey,
  getEmbeddingConfig,
} from "@/lib/openai-categorizer";
import { buildEmbeddingCacheKey } from "@/lib/sync/embedding-key";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    systemConfig: {
      findMany: vi.fn(),
    },
  },
}));

const findMany = vi.mocked(prisma.systemConfig.findMany);

type Row = { key: string; value: string };

/** Seeds the `SystemConfig` rows `getEmbeddingConfig` will read. */
function seedRows(rows: Row[]): void {
  findMany.mockResolvedValue(rows as never);
}

describe("getEmbeddingConfig", () => {
  afterEach(() => {
    findMany.mockReset();
    vi.unstubAllEnvs();
  });

  it("falls back to OPENAI_* when no EMBEDDING_* is configured", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
    ]);

    await expect(getEmbeddingConfig("embedding-model")).resolves.toEqual({
      baseURL: "https://chat.example/v1",
      apiKey: "chat-key",
      model: "embedding-model",
    });
  });

  it("uses an independent base URL with the OpenAI key", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
      { key: "EMBEDDING_BASE_URL", value: "https://embed.example/v1" },
    ]);

    await expect(getEmbeddingConfig("embedding-model")).resolves.toEqual({
      baseURL: "https://embed.example/v1",
      apiKey: "chat-key",
      model: "embedding-model",
    });
  });

  it("uses an independent API key with the OpenAI base URL", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
      { key: "EMBEDDING_API_KEY", value: "embed-key" },
    ]);

    await expect(getEmbeddingConfig("embedding-model")).resolves.toEqual({
      baseURL: "https://chat.example/v1",
      apiKey: "embed-key",
      model: "embedding-model",
    });
  });

  it("uses both independent values when both are configured", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
      { key: "EMBEDDING_BASE_URL", value: "https://embed.example/v1" },
      { key: "EMBEDDING_API_KEY", value: "embed-key" },
    ]);

    await expect(getEmbeddingConfig("embedding-model")).resolves.toEqual({
      baseURL: "https://embed.example/v1",
      apiKey: "embed-key",
      model: "embedding-model",
    });
  });

  it("treats a blank DB value as unconfigured and falls back", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
      { key: "EMBEDDING_BASE_URL", value: "   " },
      { key: "EMBEDDING_API_KEY", value: "" },
    ]);

    await expect(getEmbeddingConfig("embedding-model")).resolves.toEqual({
      baseURL: "https://chat.example/v1",
      apiKey: "chat-key",
      model: "embedding-model",
    });
  });

  it("falls through a blank DB row to the environment", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
      { key: "EMBEDDING_BASE_URL", value: "" },
    ]);
    vi.stubEnv("EMBEDDING_BASE_URL", "https://env-embed.example/v1");

    const config = await getEmbeddingConfig("embedding-model");
    expect(config?.baseURL).toBe("https://env-embed.example/v1");
  });

  it("returns null when the resolved base URL is blank", async () => {
    seedRows([{ key: "OPENAI_API_KEY", value: "chat-key" }]);

    await expect(getEmbeddingConfig("embedding-model")).resolves.toBeNull();
  });

  it("uses environment values when no DB rows exist", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
    ]);
    vi.stubEnv("EMBEDDING_BASE_URL", "https://env-embed.example/v1");
    vi.stubEnv("EMBEDDING_API_KEY", "env-embed-key");

    await expect(getEmbeddingConfig("embedding-model")).resolves.toEqual({
      baseURL: "https://env-embed.example/v1",
      apiKey: "env-embed-key",
      model: "embedding-model",
    });
  });

  it("lets a DB value override the environment", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
      { key: "EMBEDDING_BASE_URL", value: "https://db-embed.example/v1" },
    ]);
    vi.stubEnv("EMBEDDING_BASE_URL", "https://env-embed.example/v1");

    const config = await getEmbeddingConfig("embedding-model");
    expect(config?.baseURL).toBe("https://db-embed.example/v1");
  });

  it("returns null when no API key exists anywhere", async () => {
    seedRows([{ key: "EMBEDDING_BASE_URL", value: "https://embed.example/v1" }]);

    await expect(getEmbeddingConfig("embedding-model")).resolves.toBeNull();
  });

  it("trims surrounding whitespace from resolved values", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: " https://chat.example/v1 " },
      { key: "OPENAI_API_KEY", value: " chat-key " },
      { key: "EMBEDDING_BASE_URL", value: " https://embed.example/v1 " },
    ]);

    await expect(getEmbeddingConfig("embedding-model")).resolves.toEqual({
      baseURL: "https://embed.example/v1",
      apiKey: "chat-key",
      model: "embedding-model",
    });
  });
});

describe("getEmbeddingCacheKey", () => {
  afterEach(() => {
    findMany.mockReset();
    vi.unstubAllEnvs();
  });

  it("builds the key from the resolved endpoint and model", async () => {
    seedRows([
      { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
      { key: "OPENAI_API_KEY", value: "chat-key" },
      { key: "EMBEDDING_BASE_URL", value: "https://embed.example/v1/" },
    ]);

    await expect(getEmbeddingCacheKey(" model-a ")).resolves.toBe(
      "https://embed.example/v1|model-a",
    );
  });

  it("returns null when no endpoint or key is configured", async () => {
    seedRows([]);

    await expect(getEmbeddingCacheKey("model-a")).resolves.toBeNull();
  });
});

describe("buildEmbeddingCacheKey", () => {
  it("combines the normalized base URL and the trimmed model", () => {
    expect(
      buildEmbeddingCacheKey("https://embed.example/v1/", " model-a "),
    ).toBe("https://embed.example/v1|model-a");
  });

  it("treats trailing slashes as equivalent", () => {
    expect(
      buildEmbeddingCacheKey("https://embed.example/v1", "model-a"),
    ).toBe(buildEmbeddingCacheKey("https://embed.example/v1///", "model-a"));
  });

  it("changes when the endpoint changes", () => {
    expect(
      buildEmbeddingCacheKey("https://a.example/v1", "model-a"),
    ).not.toBe(buildEmbeddingCacheKey("https://b.example/v1", "model-a"));
  });

  it("changes when the model changes", () => {
    expect(
      buildEmbeddingCacheKey("https://a.example/v1", "model-a"),
    ).not.toBe(buildEmbeddingCacheKey("https://a.example/v1", "model-b"));
  });
});
