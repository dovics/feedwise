import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";

const {
  getTodaySummary,
  getUserSummaryLanguage,
  generateDailySummary,
  createDailySummary,
  withSummaryLock,
  itemCount,
} = vi.hoisted(() => ({
  getTodaySummary: vi.fn(),
  getUserSummaryLanguage: vi.fn(),
  generateDailySummary: vi.fn(),
  createDailySummary: vi.fn(),
  withSummaryLock: vi.fn(),
  itemCount: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/summary-generator", () => ({
  getTodaySummary,
  getUserSummaryLanguage,
  generateDailySummary,
  createDailySummary,
}));
vi.mock("@/lib/summary-lock", () => ({ withSummaryLock, summaryLockKey: () => "key" }));
vi.mock("@/lib/prisma", () => ({ prisma: { item: { count: itemCount } } }));
vi.mock("@/lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    logApiRequestStart: vi.fn(),
    logApiRequestSuccess: vi.fn(),
    logApiRequestError: vi.fn(),
  },
}));

import { POST } from "@/app/api/summaries/generate/route";

function request() {
  return new NextRequest("http://localhost/api/summaries/generate", { method: "POST" });
}

function signIn(id = `u-${Math.random()}`) {
  vi.mocked(getServerSession).mockResolvedValue({
    user: { id, email: `${id}@example.com`, name: "T" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

const storedSummary = {
  id: "s1",
  userId: "",
  date: new Date(),
  content: "## 已存在",
  language: "zh",
  itemCount: 3,
  articleMap: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("POST /api/summaries/generate concurrency ordering", () => {
  beforeEach(() => {
    vi.mocked(getServerSession).mockReset();
    for (const mock of [getTodaySummary, getUserSummaryLanguage, generateDailySummary, createDailySummary, withSummaryLock, itemCount]) {
      mock.mockReset();
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns today's summary without taking the lock", async () => {
    signIn();
    getTodaySummary.mockResolvedValue(storedSummary);

    const response = await POST(request());
    const body = (await response.json()) as { summary: { id: string } };

    expect(body.summary.id).toBe("s1");
    expect(withSummaryLock).not.toHaveBeenCalled();
    expect(generateDailySummary).not.toHaveBeenCalled();
  });

  it("takes the lock when no summary exists yet", async () => {
    signIn();
    getTodaySummary.mockResolvedValue(null);
    withSummaryLock.mockResolvedValue({ kind: "empty" });

    const response = await POST(request());
    const body = (await response.json()) as { summary: null };

    expect(withSummaryLock).toHaveBeenCalledTimes(1);
    expect(body.summary).toBeNull();
  });

  it("returns the summary another process wrote when the lock is lost", async () => {
    signIn();
    getTodaySummary.mockResolvedValue(null);
    withSummaryLock.mockResolvedValue({ kind: "summary", summary: { ...storedSummary, id: "theirs" } });

    const response = await POST(request());
    const body = (await response.json()) as { summary: { id: string } };

    expect(body.summary.id).toBe("theirs");
    expect(generateDailySummary).not.toHaveBeenCalled();
  });

  it("reports a timeout instead of hanging when the lock holder never lands a summary", async () => {
    signIn();
    getTodaySummary.mockResolvedValue(null);
    withSummaryLock.mockResolvedValue(null);

    const response = await POST(request());
    const body = (await response.json()) as { summary: null; error: string };

    expect(body.summary).toBeNull();
    expect(body.error).toContain("生成中");
  });
});
