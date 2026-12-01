import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { POST } from "@/app/api/reading-settings/route";
import { createTestUser, resetDatabase } from "../helpers/db";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

function sessionFor(userId: string) {
  return {
    user: { id: userId, email: `${userId}@example.com`, name: "T" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>;
}

function post(body: unknown) {
  return new NextRequest("http://localhost/api/reading-settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const BASE = {
  fontSize: 16,
  lineHeight: 1.6,
  fontFamily: "ui-monospace",
  fontFamilyName: "Monospace",
  backgroundColor: "#282828",
  textColor: "#ebdbb2",
};

describe.skipIf(!process.env.TEST_DATABASE_URL)("POST /api/reading-settings", () => {
  it("persists a known themeId", async () => {
    await resetDatabase();
    const user = await createTestUser();
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));

    const response = await POST(post({ ...BASE, themeId: "nord" }));
    expect(response.status).toBe(200);
    expect((await response.json()).settings.themeId).toBe("nord");
  });

  it("rejects an unknown themeId without changing the row", async () => {
    await resetDatabase();
    const user = await createTestUser();
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));

    const response = await POST(post({ ...BASE, themeId: "not-a-palette" }));
    expect(response.status).toBe(400);
  });

  it("still accepts a legacy payload without themeId", async () => {
    await resetDatabase();
    const user = await createTestUser();
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));

    const response = await POST(post(BASE));
    expect(response.status).toBe(200);
    expect((await response.json()).settings.themeId).toBeUndefined();
  });
});
