import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { buildMarkReadAboveQuery } from "@/lib/items/page-query";
import {
  isInvalidRegularExpressionError,
  resolveListFilters,
} from "@/lib/items/list-filters";

/**
 * `POST /api/items/mark-read-above`
 *
 * Body: the cursor row plus the list's current query, exactly as the home page
 * sends it to `GET /api/items`:
 *
 *   { beforeItemId, feedId?, tag?, bookmarked?, q?, scope?, sort?, read? }
 *
 * Marks every *unread* row that sits before `beforeItemId` in the current
 * list sequence read. The cursor row and everything below it are untouched —
 * that is the whole point: an infinite list lets the user clear what they
 * have already scrolled past without also clearing what they have not.
 *
 * There are three read-clearing actions and their scopes must not be merged:
 * - `PATCH /api/items/[id]/read` — one row.
 * - `POST /api/items/mark-all-read` — the whole feed/tag scope, ignoring the
 *   user's position in the list.
 * - this route — one direction from a cursor, within the visible filters.
 *
 * The id set is derived server-side from the same `resolveListFilters` +
 * ordering + cursor predicate the list route uses; the request never carries
 * an id array, so a stale client page cannot mark the wrong rows. Scope always
 * starts from the caller's own feeds, so another user's item id is never a
 * usable cursor.
 */

const payloadSchemaKeys = [
  "beforeItemId",
  "feedId",
  "tag",
  "bookmarked",
  "q",
  "scope",
  "sort",
  "read",
] as const;

type Payload = Partial<Record<(typeof payloadSchemaKeys)[number], unknown>>;

/**
 * Rebuilds the list's query string from the JSON body. Only the fields that
 * decide the sequence are forwarded — `beforeItemId` itself is a cursor, not a
 * filter, and must never leak into the resolved scope.
 */
function toSearchParams(payload: Payload): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of payloadSchemaKeys) {
    if (key === "beforeItemId") {
      continue;
    }
    const value = payload[key];
    if (typeof value !== "string" || value.length === 0) {
      continue;
    }
    // `read` is the one boolean-shaped filter the list route reads verbatim.
    if (key === "read" && value !== "true" && value !== "false") {
      continue;
    }
    params.set(key, value);
  }
  return params;
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  let userId: string | undefined;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError(
        "POST",
        "/api/items/mark-read-above",
        new Error("Unauthorized"),
        undefined,
        Date.now() - startTime,
      );
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;

    const body = (await req.json().catch(() => null)) as Payload | null;
    const beforeItemId =
      body && typeof body.beforeItemId === "string" ? body.beforeItemId.trim() : "";

    if (!beforeItemId) {
      return NextResponse.json(
        { error: "beforeItemId is required" },
        { status: 400 },
      );
    }

    logger.logApiRequestStart("POST", "/api/items/mark-read-above", userId, {
      beforeItemId,
      feedId: typeof body?.feedId === "string" ? body.feedId : undefined,
      tag: typeof body?.tag === "string" ? body.tag : undefined,
      sort: typeof body?.sort === "string" ? body.sort : undefined,
      read: typeof body?.read === "string" ? body.read : undefined,
    });

    // The same resolver as `GET /api/items`, so "the list I saw" and "the rows
    // I just cleared" cannot disagree about scope or ordering.
    const filters = await resolveListFilters(userId, toSearchParams(body ?? {}));

    const runUpdate = (activeFilters: typeof filters.titleFilters) =>
      prisma.$executeRaw(
        buildMarkReadAboveQuery({
          ...filters,
          titleFilters: activeFilters,
          cursorId: beforeItemId,
        }),
      );

    let count: number;
    try {
      count = await runUpdate(filters.titleFilters);
    } catch (error) {
      if (!isInvalidRegularExpressionError(error)) {
        throw error;
      }
      // Mirrors the page and sibling routes: a regex Postgres cannot run is
      // dropped rather than failing the action the user asked for.
      logger.warn(
        "Postgres rejected the title filter; marking rows read without it",
        { userId, beforeItemId },
        error as Error,
      );
      count = await runUpdate([]);
    }

    logger.logApiRequestSuccess(
      "POST",
      "/api/items/mark-read-above",
      userId,
      Date.now() - startTime,
      { count },
    );

    return NextResponse.json({ count });
  } catch (error) {
    logger.logApiRequestError(
      "POST",
      "/api/items/mark-read-above",
      error as Error,
      userId,
      Date.now() - startTime,
    );
    return NextResponse.json(
      { error: "Failed to mark items above as read" },
      { status: 500 },
    );
  }
}
