import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { getSyncConfig, resetSyncConfigCache } from "@/lib/sync/config";
import { PATCH as patchConfig } from "@/app/api/admin/config/[id]/route";
import {
  POST as postRetrySkipped,
} from "@/app/api/admin/worker/embeddings/retry-skipped/route";
import {
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(),
}));

const mockedGetServerSession = vi.mocked(getServerSession);
const MS_PER_DAY = 86_400_000;

function signInAs(userId: string, role = "ADMIN"): void {
  mockedGetServerSession.mockResolvedValue({
    user: {
      id: userId,
      email: `${userId}@example.com`,
      name: "Test User",
      role,
    },
    expires: new Date(Date.now() + MS_PER_DAY).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

function configParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

function patchRequest(value: string): NextRequest {
  return new NextRequest("http://localhost/api/admin/config/EMBEDDING_BASE_URL", {
    method: "PATCH",
    body: JSON.stringify({ value }),
    headers: { "content-type": "application/json" },
  });
}

const EMBEDDING_KEYS = [
  "OPENAI_BASE_URL",
  "OPENAI_API_KEY",
  "EMBEDDING_BASE_URL",
  "EMBEDDING_API_KEY",
  "EMBEDDING_MODEL",
];

async function seedConfig(rows: Array<{ key: string; value: string }>) {
  await prisma.systemConfig.createMany({ data: rows, skipDuplicates: true });
}

async function seedSkippedEmbedding(feedId: string, title: string) {
  return prisma.item.create({
    data: {
      feedId,
      title,
      contentHash: `hash-${title}`,
      embeddingStatus: "SKIPPED",
      embeddingAttempts: 3,
    },
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "embedding config recovery",
  () => {
    beforeEach(async () => {
      await resetDatabase();
      await prisma.systemConfig.deleteMany({
        where: { key: { in: EMBEDDING_KEYS } },
      });
      resetSyncConfigCache();
      mockedGetServerSession.mockReset();
    });

    it("rejects non-admins on the manual retry endpoint", async () => {
      const user = await prisma.user.create({
        data: {
          email: "user@example.com",
          password: "x",
          role: "USER",
        },
      });
      signInAs(user.id, "USER");

      const response = await postRetrySkipped();
      expect(response.status).toBe(403);
    });

    it("resets SKIPPED items to PENDING with zero attempts", async () => {
      const admin = await prisma.user.create({
        data: { email: "admin@example.com", password: "x", role: "ADMIN" },
      });
      const { feed } = await createTestUserWithFeed();
      const skipped = await seedSkippedEmbedding(feed.id, "Skipped");
      const done = await prisma.item.create({
        data: {
          feedId: feed.id,
          title: "Done",
          contentHash: "hash-done",
          embeddingStatus: "DONE",
        },
      });
      signInAs(admin.id, "ADMIN");

      const response = await postRetrySkipped();
      expect(response.status).toBe(200);
      const body = (await response.json()) as { reset: number };
      expect(body.reset).toBe(1);

      const afterSkipped = await prisma.item.findUniqueOrThrow({
        where: { id: skipped.id },
      });
      expect(afterSkipped.embeddingStatus).toBe("PENDING");
      expect(afterSkipped.embeddingAttempts).toBe(0);

      const afterDone = await prisma.item.findUniqueOrThrow({
        where: { id: done.id },
      });
      expect(afterDone.embeddingStatus).toBe("DONE");
    });

    it("auto-resets SKIPPED items when EMBEDDING_BASE_URL changes", async () => {
      const admin = await prisma.user.create({
        data: { email: "admin@example.com", password: "x", role: "ADMIN" },
      });
      const { feed } = await createTestUserWithFeed();
      const skipped = await seedSkippedEmbedding(feed.id, "Skipped");
      await seedConfig([
        { key: "EMBEDDING_BASE_URL", value: "https://old.example/v1" },
      ]);
      signInAs(admin.id, "ADMIN");

      const response = await patchConfig(
        patchRequest("https://new.example/v1"),
        configParams("EMBEDDING_BASE_URL"),
      );
      expect(response.status).toBe(200);

      const after = await prisma.item.findUniqueOrThrow({
        where: { id: skipped.id },
      });
      expect(after.embeddingStatus).toBe("PENDING");
      expect(after.embeddingAttempts).toBe(0);
    });

    it("auto-resets when EMBEDDING_API_KEY or EMBEDDING_MODEL changes", async () => {
      const admin = await prisma.user.create({
        data: { email: "admin@example.com", password: "x", role: "ADMIN" },
      });
      const { feed } = await createTestUserWithFeed();
      const first = await seedSkippedEmbedding(feed.id, "Skipped one");
      const second = await seedSkippedEmbedding(feed.id, "Skipped two");
      await seedConfig([
        { key: "EMBEDDING_API_KEY", value: "old-key" },
        { key: "EMBEDDING_MODEL", value: "old-model" },
      ]);
      signInAs(admin.id, "ADMIN");

      await patchConfig(
        new NextRequest("http://localhost/api/admin/config/EMBEDDING_API_KEY", {
          method: "PATCH",
          body: JSON.stringify({ value: "new-key" }),
          headers: { "content-type": "application/json" },
        }),
        configParams("EMBEDDING_API_KEY"),
      );

      let afterFirst = await prisma.item.findUniqueOrThrow({
        where: { id: first.id },
      });
      expect(afterFirst.embeddingStatus).toBe("PENDING");

      // Re-skip, then change the model: the same recovery applies.
      await prisma.item.update({
        where: { id: second.id },
        data: { embeddingStatus: "SKIPPED", embeddingAttempts: 3 },
      });
      await prisma.item.update({
        where: { id: first.id },
        data: { embeddingStatus: "SKIPPED", embeddingAttempts: 3 },
      });

      await patchConfig(
        new NextRequest("http://localhost/api/admin/config/EMBEDDING_MODEL", {
          method: "PATCH",
          body: JSON.stringify({ value: "new-model" }),
          headers: { "content-type": "application/json" },
        }),
        configParams("EMBEDDING_MODEL"),
      );

      afterFirst = await prisma.item.findUniqueOrThrow({
        where: { id: first.id },
      });
      expect(afterFirst.embeddingStatus).toBe("PENDING");
    });

    it("invalidates the cached sync config so the new model is used", async () => {
      const admin = await prisma.user.create({
        data: { email: "admin@example.com", password: "x", role: "ADMIN" },
      });
      await seedConfig([{ key: "EMBEDDING_MODEL", value: "old-model" }]);
      signInAs(admin.id, "ADMIN");

      // Prime the 60s cache with the old value.
      await expect(getSyncConfig()).resolves.toMatchObject({
        embeddingModel: "old-model",
      });

      await patchConfig(
        new NextRequest("http://localhost/api/admin/config/EMBEDDING_MODEL", {
          method: "PATCH",
          body: JSON.stringify({ value: "new-model" }),
          headers: { "content-type": "application/json" },
        }),
        configParams("EMBEDDING_MODEL"),
      );

      await expect(getSyncConfig()).resolves.toMatchObject({
        embeddingModel: "new-model",
      });
    });

    it("does not reset when the value is unchanged", async () => {      const admin = await prisma.user.create({
        data: { email: "admin@example.com", password: "x", role: "ADMIN" },
      });
      const { feed } = await createTestUserWithFeed();
      const skipped = await seedSkippedEmbedding(feed.id, "Skipped");
      await seedConfig([
        { key: "EMBEDDING_MODEL", value: "same-model" },
      ]);
      signInAs(admin.id, "ADMIN");

      await patchConfig(
        new NextRequest("http://localhost/api/admin/config/EMBEDDING_MODEL", {
          method: "PATCH",
          body: JSON.stringify({ value: "same-model" }),
          headers: { "content-type": "application/json" },
        }),
        configParams("EMBEDDING_MODEL"),
      );

      const after = await prisma.item.findUniqueOrThrow({
        where: { id: skipped.id },
      });
      expect(after.embeddingStatus).toBe("SKIPPED");
    });
  },
);
