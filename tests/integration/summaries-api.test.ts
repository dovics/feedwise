import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { GET as listSummaries } from "@/app/api/summaries/route";
import { GET as getSummaryForDate } from "@/app/api/summaries/[date]/route";
import { createTestUser, resetDatabase } from "../helpers/db";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

const mockedGetServerSession = vi.mocked(getServerSession);

function signInAs(userId: string | null): void {
  mockedGetServerSession.mockResolvedValue(
    userId
      ? ({
          user: { id: userId, email: `${userId}@example.com`, name: "T" },
          expires: new Date(Date.now() + 86_400_000).toISOString(),
        } as Awaited<ReturnType<typeof getServerSession>>)
      : null,
  );
}

/** A @db.Date is stored as UTC midnight; build the value Prisma round-trips. */
function day(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

async function seed(userId: string, date: string, content = `content ${date}`) {
  return prisma.dailySummary.create({
    data: {
      userId,
      date: day(date),
      content,
      language: "zh",
      itemCount: 3,
      articleMap: { 1: "https://example.com/1" },
    },
  });
}

function listRequest(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/summaries${query}`);
}

function dayRequest(date: string): NextRequest {
  return new NextRequest(`http://localhost/api/summaries/${date}`);
}

const dateParams = (date: string) => ({ params: Promise.resolve({ date }) });

describe.skipIf(!process.env.TEST_DATABASE_URL)("summaries API", () => {
  let userId: string;

  beforeEach(async () => {
    vi.mocked(getServerSession).mockReset();
    await resetDatabase();
    const user = await createTestUser();
    userId = user.id;
  });

  describe("GET /api/summaries", () => {
    it("requires a session", async () => {
      signInAs(null);
      const res = await listSummaries(listRequest());
      expect(res.status).toBe(401);
    });

    it("lists the user's summaries newest-first without content", async () => {
      signInAs(userId);
      await seed(userId, "2026-12-01");
      await seed(userId, "2026-12-03");
      await seed(userId, "2026-12-02");

      const res = await listSummaries(listRequest());
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        summaries: Array<Record<string, unknown>>;
        hasMore: boolean;
      };

      expect(body.summaries.map((s) => s.date)).toEqual([
        "2026-12-03",
        "2026-12-02",
        "2026-12-01",
      ]);
      expect(body.hasMore).toBe(false);
      // `content` is megabytes over a year; the list must not carry it.
      for (const summary of body.summaries) {
        expect(summary).not.toHaveProperty("content");
        expect(summary).toMatchObject({ itemCount: 3, language: "zh" });
        expect(summary.id).toEqual(expect.any(String));
      }
    });

    it("paginates with limit and reports hasMore", async () => {
      signInAs(userId);
      await seed(userId, "2026-11-01");
      await seed(userId, "2026-11-02");
      await seed(userId, "2026-11-03");

      const first = (await (await listSummaries(listRequest("?page=1&limit=2"))).json()) as {
        summaries: Array<{ date: string }>;
        hasMore: boolean;
      };
      expect(first.summaries.map((s) => s.date)).toEqual(["2026-11-03", "2026-11-02"]);
      expect(first.hasMore).toBe(true);

      const second = (await (await listSummaries(listRequest("?page=2&limit=2"))).json()) as {
        summaries: Array<{ date: string }>;
        hasMore: boolean;
      };
      expect(second.summaries.map((s) => s.date)).toEqual(["2026-11-01"]);
      expect(second.hasMore).toBe(false);
    });

    it("never returns another user's summaries", async () => {
      const other = await createTestUser();
      await seed(other.id, "2026-12-01");
      signInAs(userId);
      await seed(userId, "2026-12-02");

      const body = (await (await listSummaries(listRequest())).json()) as {
        summaries: Array<{ date: string }>;
      };
      expect(body.summaries.map((s) => s.date)).toEqual(["2026-12-02"]);
    });
  });

  describe("GET /api/summaries/[date]", () => {
    it("requires a session", async () => {
      signInAs(null);
      const res = await getSummaryForDate(dayRequest("2026-12-01"), dateParams("2026-12-01"));
      expect(res.status).toBe(401);
    });

    it("returns one day's full summary with its articleMap", async () => {
      signInAs(userId);
      await seed(userId, "2026-12-01");

      const res = await getSummaryForDate(dayRequest("2026-12-01"), dateParams("2026-12-01"));
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        summary: { date: string; content: string; articleMap: Record<string, string> };
      };
      expect(body.summary.date).toBe("2026-12-01");
      expect(body.summary.content).toBe("content 2026-12-01");
      expect(body.summary.articleMap).toEqual({ 1: "https://example.com/1" });
    });

    it("404s for a day the user has no summary for", async () => {
      signInAs(userId);
      const res = await getSummaryForDate(dayRequest("2026-12-09"), dateParams("2026-12-09"));
      expect(res.status).toBe(404);
    });

    it("cannot read another user's summary by date", async () => {
      const other = await createTestUser();
      await seed(other.id, "2026-12-01");
      signInAs(userId);

      const res = await getSummaryForDate(dayRequest("2026-12-01"), dateParams("2026-12-01"));
      // Indistinguishable from "no summary", so the endpoint is not an existence oracle.
      expect(res.status).toBe(404);
    });

    it("rejects a malformed or impossible date", async () => {
      signInAs(userId);
      for (const bad of ["2026-2-3", "2026-02-30", "yesterday"]) {
        const res = await getSummaryForDate(dayRequest(bad), dateParams(bad));
        expect(res.status).toBe(400);
      }
    });
  });
});
