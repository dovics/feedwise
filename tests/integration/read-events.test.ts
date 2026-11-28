import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { PATCH as patchItemRead } from "@/app/api/items/[id]/read/route";
import { POST as postItemEvent } from "@/app/api/items/[id]/events/route";
import {
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(),
}));

const mockedGetServerSession = vi.mocked(getServerSession);

/** Signs the following requests in as `userId`. */
function signInAs(userId: string): void {
  mockedGetServerSession.mockResolvedValue({
    user: { id: userId, email: `${userId}@example.com`, name: "Test User" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

/** Builds a request with a JSON body for a route handler. */
function jsonRequest(
  method: "PATCH" | "POST",
  path: string,
  body: unknown,
): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function itemParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "item read events and source semantics",
  () => {
    beforeEach(async () => {
      await resetDatabase();
      mockedGetServerSession.mockReset();
    });

    describe("PATCH /api/items/[id]/read", () => {
      it("open source marks read without an event", async () => {
        const { user, feed } = await createTestUserWithFeed();
        const item = await prisma.item.create({
          data: { title: "Opened item", feedId: feed.id },
        });
        signInAs(user.id);

        const response = await patchItemRead(
          jsonRequest("PATCH", `/api/items/${item.id}/read`, {
            read: true,
            source: "open",
          }),
          itemParams(item.id),
        );

        expect(response.status).toBe(200);
        const after = await prisma.item.findUniqueOrThrow({
          where: { id: item.id },
        });
        expect(after.read).toBe(true);
        expect(await prisma.itemEvent.count({ where: { itemId: item.id } })).toBe(
          0,
        );
        expect(
          await prisma.userPreference.findUnique({ where: { userId: user.id } }),
        ).toBeNull();
      });

      it("dismiss source creates DISMISS and dirties user", async () => {
        const { user, feed } = await createTestUserWithFeed();
        const item = await prisma.item.create({
          data: { title: "Dismissed item", feedId: feed.id },
        });
        signInAs(user.id);

        const response = await patchItemRead(
          jsonRequest("PATCH", `/api/items/${item.id}/read`, {
            read: true,
            source: "dismiss",
          }),
          itemParams(item.id),
        );

        expect(response.status).toBe(200);
        const after = await prisma.item.findUniqueOrThrow({
          where: { id: item.id },
        });
        expect(after.read).toBe(true);

        const events = await prisma.itemEvent.findMany({
          where: { userId: user.id, itemId: item.id },
        });
        expect(events).toHaveLength(1);
        expect(events[0].type).toBe("DISMISS");

        const preference = await prisma.userPreference.findUnique({
          where: { userId: user.id },
        });
        expect(preference?.needsRescore).toBe(true);
      });

      it("does not record an event when marking unread", async () => {
        const { user, feed } = await createTestUserWithFeed();
        const item = await prisma.item.create({
          data: { title: "Unread item", feedId: feed.id, read: true },
        });
        signInAs(user.id);

        const response = await patchItemRead(
          jsonRequest("PATCH", `/api/items/${item.id}/read`, {
            read: false,
            source: "dismiss",
          }),
          itemParams(item.id),
        );

        expect(response.status).toBe(200);
        const after = await prisma.item.findUniqueOrThrow({
          where: { id: item.id },
        });
        expect(after.read).toBe(false);
        expect(await prisma.itemEvent.count({ where: { itemId: item.id } })).toBe(
          0,
        );
      });
    });

    describe("POST /api/items/[id]/events", () => {
      it("records OPEN_EXTERNAL", async () => {
        const { user, feed } = await createTestUserWithFeed();
        const item = await prisma.item.create({
          data: { title: "External item", feedId: feed.id },
        });
        signInAs(user.id);

        const response = await postItemEvent(
          jsonRequest("POST", `/api/items/${item.id}/events`, {
            type: "OPEN_EXTERNAL",
          }),
          itemParams(item.id),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true });

        const events = await prisma.itemEvent.findMany({
          where: { userId: user.id, itemId: item.id },
        });
        expect(events).toHaveLength(1);
        expect(events[0].type).toBe("OPEN_EXTERNAL");

        const preference = await prisma.userPreference.findUnique({
          where: { userId: user.id },
        });
        expect(preference?.needsRescore).toBe(true);
      });

      it("records OPEN_READER", async () => {
        const { user, feed } = await createTestUserWithFeed();
        const item = await prisma.item.create({
          data: { title: "Reader item", feedId: feed.id },
        });
        signInAs(user.id);

        const response = await postItemEvent(
          jsonRequest("POST", `/api/items/${item.id}/events`, {
            type: "OPEN_READER",
          }),
          itemParams(item.id),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true });

        const events = await prisma.itemEvent.findMany({
          where: { userId: user.id, itemId: item.id },
        });
        expect(events).toHaveLength(1);
        expect(events[0].type).toBe("OPEN_READER");

        const preference = await prisma.userPreference.findUnique({
          where: { userId: user.id },
        });
        expect(preference?.needsRescore).toBe(true);
      });

      it("rejects arbitrary event types", async () => {
        const { user, feed } = await createTestUserWithFeed();
        const item = await prisma.item.create({
          data: { title: "Invalid event item", feedId: feed.id },
        });
        signInAs(user.id);

        const response = await postItemEvent(
          jsonRequest("POST", `/api/items/${item.id}/events`, {
            type: "DISMISS",
          }),
          itemParams(item.id),
        );

        expect(response.status).toBe(400);
        expect(await prisma.itemEvent.count({ where: { itemId: item.id } })).toBe(
          0,
        );
      });
    });
  },
);
