import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";

const { findUnique, update } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { item: { findUnique, update } },
}));
vi.mock("@/lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    logApiRequestStart: vi.fn(),
    logApiRequestSuccess: vi.fn(),
    logApiRequestError: vi.fn(),
  },
}));

import { PUT as putBookmark } from "@/app/api/items/[id]/bookmark/route";

const mockedGetServerSession = vi.mocked(getServerSession);

function signInAs(userId = "u1"): void {
  mockedGetServerSession.mockResolvedValue({
    user: { id: userId, email: `${userId}@example.com`, name: "Test User" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/items/i1/bookmark", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ id: "i1" }) };

const storedItem = {
  id: "i1",
  title: "An article",
  bookmarked: false,
  bookmarkedAt: null,
  priorityScore: 0.42,
  feed: { userId: "u1" },
};

beforeEach(() => {
  findUnique.mockReset();
  update.mockReset();
  mockedGetServerSession.mockReset();
});

describe("PUT /api/items/[id]/bookmark", () => {
  it("writes only the bookmark fields, never the scoring inputs", async () => {
    signInAs();
    findUnique.mockResolvedValue(storedItem);
    update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...storedItem,
      ...data,
    }));

    const response = await putBookmark(request({ bookmarked: true }), params);

    expect(response.status).toBe(200);
    const data = (update.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;
    expect(Object.keys(data).sort()).toEqual(["bookmarked", "bookmarkedAt"]);
    expect(data.bookmarked).toBe(true);
    expect(data.bookmarkedAt).toBeInstanceOf(Date);

    // Bookmarking must stay out of the rating / rescore pipeline entirely:
    // touching either would leak a to-do into the user's taste vector.
    expect(update).toHaveBeenCalledTimes(1);
    const body = (await response.json()) as { bookmarked: boolean };
    expect(body.bookmarked).toBe(true);
  });

  it("clears the timestamp when un-bookmarking", async () => {
    signInAs();
    findUnique.mockResolvedValue({
      ...storedItem,
      bookmarked: true,
      bookmarkedAt: new Date("2026-01-01T00:00:00Z"),
    });
    update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...storedItem,
      ...data,
    }));

    const response = await putBookmark(request({ bookmarked: false }), params);

    expect(response.status).toBe(200);
    const data = (update.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toEqual({ bookmarked: false, bookmarkedAt: null });
  });
});
