import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { resetSkippedEmbeddings } from "@/lib/sync/embedding-recovery";

/**
 * `POST /api/admin/worker/embeddings/retry-skipped`
 *
 * Admin-only fallback for recovering embeddings after an endpoint or key fix:
 * re-queues every `SKIPPED` item. Returns the number of items reset.
 */
export async function POST() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role || "")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const reset = await resetSkippedEmbeddings();
    return NextResponse.json({ reset });
  } catch (error) {
    console.error("Failed to reset skipped embeddings:", error);
    return NextResponse.json(
      { error: "Failed to reset skipped embeddings" },
      { status: 500 },
    );
  }
}
