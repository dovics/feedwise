import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import {
  buildItemSiblingQuery,
  type SiblingDirection,
} from "@/lib/items/page-query";
import {
  isInvalidRegularExpressionError,
  resolveListFilters,
} from "@/lib/items/list-filters";

/**
 * `GET /api/items/[id]/siblings?sort=…&read=…&…`
 *
 * Returns the ids immediately before and after `id` in the list sequence the
 * reader was opened from. The reader keeps walking a whole list without paging
 * it into `sessionStorage`, and because the filters are the list route's own
 * query string, the ordering is guaranteed to be identical.
 *
 * A `null` neighbour is a boundary (first / last item), not an error.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const startTime = Date.now();
  let userId: string | undefined;
  const { id: itemId } = await params;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError(
        "GET",
        `/api/items/${itemId}/siblings`,
        new Error("Unauthorized"),
        undefined,
        Date.now() - startTime,
      );
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;

    // Scoping the filters to the caller's feeds keeps the cursor item private:
    // /api/items would never include another user's row either.
    const filters = await resolveListFilters(userId, req.nextUrl.searchParams);

    const findSibling = async (direction: SiblingDirection) => {
      const query = (activeFilters: typeof filters.titleFilters) =>
        buildItemSiblingQuery({
          ...filters,
          titleFilters: activeFilters,
          cursorId: itemId,
          direction,
        });

      try {
        const rows = await prisma.$queryRaw<{ id: string }[]>(query(filters.titleFilters));
        return rows[0]?.id ?? null;
      } catch (error) {
        if (!isInvalidRegularExpressionError(error)) {
          throw error;
        }
        logger.warn(
          "Postgres rejected the title filter; resolving neighbours without it",
          { userId, itemId },
          error as Error,
        );
        const rows = await prisma.$queryRaw<{ id: string }[]>(query([]));
        return rows[0]?.id ?? null;
      }
    };

    const [prevId, nextId] = await Promise.all([
      findSibling("prev"),
      findSibling("next"),
    ]);

    logger.logApiRequestSuccess(
      "GET",
      `/api/items/${itemId}/siblings`,
      userId,
      Date.now() - startTime,
      { hasPrev: prevId !== null, hasNext: nextId !== null },
    );

    return NextResponse.json({ prevId, nextId });
  } catch (error) {
    logger.logApiRequestError(
      "GET",
      `/api/items/${itemId}/siblings`,
      error as Error,
      userId,
      Date.now() - startTime,
    );
    return NextResponse.json(
      { error: "Failed to resolve neighbouring items" },
      { status: 500 },
    );
  }
}
