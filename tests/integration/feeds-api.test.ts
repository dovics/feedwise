import { describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { GET as getFeeds } from "@/app/api/feeds/route";
import { createTestUserWithFeed, resetDatabase } from "../helpers/db";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

describe.skipIf(!process.env.TEST_DATABASE_URL)("GET /api/feeds", () => {
  it("does not expose a feed rating", async () => {
    await resetDatabase();
    const { user } = await createTestUserWithFeed();
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: user.id, email: `${user.id}@example.com`, name: "T" },
      expires: new Date(Date.now() + 86_400_000).toISOString(),
    } as Awaited<ReturnType<typeof getServerSession>>);

    const response = await getFeeds();
    const body = await response.json();
    expect(response.status).toBe(200);
    // Precondition: otherwise the not.toHaveProperty checks below would pass
    // vacuously against `undefined`.
    expect(body.feeds).toHaveLength(1);
    expect(body.feeds[0]).not.toHaveProperty("rating");
    expect(body.feeds[0]).not.toHaveProperty("ratingUpdatedAt");
  });
});
