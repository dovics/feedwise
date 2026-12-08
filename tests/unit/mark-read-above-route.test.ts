import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";

const { executeRaw } = vi.hoisted(() => ({ executeRaw: vi.fn() }));

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $executeRaw: executeRaw } }));
// Keep the real error classifier and stub only the resolver: the route's
// contract is "use the list route's resolver", which the assertions inspect.
vi.mock("@/lib/items/list-filters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/items/list-filters")>();
  return { ...actual, resolveListFilters: vi.fn() };
});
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

import { POST } from "@/app/api/items/mark-read-above/route";
import { resolveListFilters } from "@/lib/items/list-filters";

const mockedSession = vi.mocked(getServerSession);
const mockedResolve = vi.mocked(resolveListFilters);

function signInAs(userId = "u1") {
  mockedSession.mockResolvedValue({
    user: { id: userId, email: `${userId}@example.com`, name: "T" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/items/mark-read-above", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const resolved = {
  feedIds: ["f1"],
  titleFilters: [],
  readStatus: false,
  bookmarked: null,
  searchQuery: null,
  searchScope: null,
  usePriority: true,
};

beforeEach(() => {
  mockedSession.mockReset();
  executeRaw.mockReset();
  mockedResolve.mockReset();
  mockedResolve.mockResolvedValue(resolved);
});

describe("POST /api/items/mark-read-above", () => {
  it("returns 401 when signed out", async () => {
    mockedSession.mockResolvedValue(null);
    const response = await POST(request({ beforeItemId: "i1" }));
    expect(response.status).toBe(401);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it("rejects a missing cursor instead of guessing one", async () => {
    signInAs();
    const response = await POST(request({}));
    expect(response.status).toBe(400);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it("resolves the scope with the list route's own resolver", async () => {
    signInAs("u1");
    executeRaw.mockResolvedValue(3);
    const response = await POST(
      request({
        beforeItemId: "i1",
        feedId: "f1",
        tag: "tech",
        q: "rust",
        scope: "title",
        sort: "time",
        read: "false",
        bookmarked: "true",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 3 });

    const [userId, params] = mockedResolve.mock.calls[0] as [string, URLSearchParams];
    expect(userId).toBe("u1");
    expect(params.get("feedId")).toBe("f1");
    expect(params.get("tag")).toBe("tech");
    expect(params.get("q")).toBe("rust");
    expect(params.get("scope")).toBe("title");
    expect(params.get("sort")).toBe("time");
    expect(params.get("read")).toBe("false");
    expect(params.get("bookmarked")).toBe("true");
    // The cursor is not a filter and must never be resolved as one.
    expect(params.get("beforeItemId")).toBeNull();
  });

  it("falls back to the unfiltered write when Postgres rejects a title regex", async () => {
    signInAs();
    // The exact shape `isInvalidRegularExpressionError` recognises: a Prisma
    // P2010 whose meta carries the Postgres SQLSTATE for a bad regex.
    const regexError = Object.assign(new Error("invalid regular expression"), {
      code: "P2010",
      meta: { code: "2201B", message: "invalid regular expression: quantifier operand invalid" },
    });
    executeRaw.mockRejectedValueOnce(regexError).mockResolvedValueOnce(2);
    mockedResolve.mockResolvedValue({
      ...resolved,
      titleFilters: [{ feedId: "f1", pattern: "(?p)(?<" }],
    });

    const response = await POST(request({ beforeItemId: "i1" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 2 });
    expect(executeRaw).toHaveBeenCalledTimes(2);
    // Second attempt drops the filters but keeps the same scope otherwise.
    const retryQuery = executeRaw.mock.calls[1][0] as { values: unknown[] };
    expect(retryQuery.values).not.toContain("(?p)(?<");
  });

  it("reports a 500 and does not pretend rows were written on other errors", async () => {
    signInAs();
    executeRaw.mockRejectedValue(new Error("connection lost"));
    const response = await POST(request({ beforeItemId: "i1" }));
    expect(response.status).toBe(500);
  });
});
