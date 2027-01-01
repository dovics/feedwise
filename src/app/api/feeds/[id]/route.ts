import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { Prisma as PrismaNamespace } from "@/generated/prisma/client";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { syncFeed } from "@/lib/sync/sync-feed";
import { MAX_FALLBACK_URLS, normalizeFallbackUrls } from "@/lib/feed-urls";
import { z } from "zod";

const httpUrl = z
  .string()
  .url()
  .refine((value) => /^https?:\/\//i.test(value), {
    message: "Only http(s) URLs are supported"
  });

const updateFeedSchema = z.object({
  url: httpUrl.optional(),
  fallbackUrls: z.array(z.string().max(2048)).max(MAX_FALLBACK_URLS + 20).optional(),
  tags: z.array(z.string().min(1).max(50)).optional(),
  defaultReadStatus: z.boolean().optional(),
  titleFilter: z.string().nullable().optional()
});

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

interface FeedUpdateData {
  url?: string;
  fallbackUrls?: string[];
  tags?: string[];
  defaultReadStatus?: boolean;
  titleFilter?: string | null;
  etag?: string | null;
  lastModified?: string | null;
  consecutiveFailures?: number;
  lastError?: string | null;
  lastErrorDetail?: Prisma.InputJsonValue | typeof PrismaNamespace.DbNull;
  lastSuccessUrl?: string | null;
  nextFetchAt?: Date;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    (typeof error === "object" &&
      error !== null &&
      (error as { code?: string }).code === "P2002") ||
    (error instanceof Error && error.message.includes("unique constraint"))
  );
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: feedId } = await params;

    const existingFeed = await prisma.feed.findUnique({
      where: { id: feedId }
    });

    if (!existingFeed) {
      return NextResponse.json({ error: "Feed not found" }, { status: 404 });
    }

    if (existingFeed.userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const { url, fallbackUrls: rawFallbackUrls, tags, defaultReadStatus, titleFilter } = updateFeedSchema.parse(body);

    const urlChanged = url !== undefined && url !== existingFeed.url;
    const effectiveUrl = url ?? existingFeed.url;
    const fallbackUrls = rawFallbackUrls !== undefined
      ? normalizeFallbackUrls(effectiveUrl, rawFallbackUrls)
      : undefined;
    if (fallbackUrls?.some((value) => !isHttpUrl(value))) {
      return NextResponse.json(
        { error: "备用地址格式无效：仅支持 http(s) URL" },
        { status: 400 },
      );
    }
    const fallbackChanged =
      fallbackUrls !== undefined &&
      (fallbackUrls.length !== existingFeed.fallbackUrls.length ||
        fallbackUrls.some((value, index) => value !== existingFeed.fallbackUrls[index]));

    const updateData: FeedUpdateData = {};
    if (urlChanged) {
      updateData.url = url;
      // Validators belong to the old address; reusing them against the new one
      // could produce a false 304. Reset failure state so the new address is
      // attempted immediately rather than waiting out an old backoff.
      updateData.etag = null;
      updateData.lastModified = null;
      updateData.consecutiveFailures = 0;
      updateData.lastError = null;
      updateData.lastErrorDetail = PrismaNamespace.DbNull;
      updateData.lastSuccessUrl = null;
      updateData.nextFetchAt = new Date();
    }
    if (fallbackUrls !== undefined) {
      updateData.fallbackUrls = fallbackUrls;
      if (fallbackChanged && !urlChanged) {
        // A new fallback list changes the candidate set; clear old failure
        // state so the retry runs now. The primary's validators stay valid
        // because the primary address itself did not change.
        updateData.consecutiveFailures = 0;
        updateData.lastError = null;
        updateData.lastErrorDetail = PrismaNamespace.DbNull;
        updateData.nextFetchAt = new Date();
      }
    }
    if (tags !== undefined) {
      updateData.tags = tags;
    }
    if (defaultReadStatus !== undefined) {
      updateData.defaultReadStatus = defaultReadStatus;
    }
    if (titleFilter !== undefined) {
      updateData.titleFilter = titleFilter || null;
    }

    let updatedFeed: Awaited<ReturnType<typeof prisma.feed.update>>;
    try {
      updatedFeed = await prisma.feed.update({
        where: { id: feedId },
        data: updateData
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return NextResponse.json({ error: "该 RSS 源已存在" }, { status: 409 });
      }
      throw error;
    }

    // 只在默认状态真正改变时批量同步现有 items；客户端每次保存都会带上该字段，
    // 仅凭"字段存在"重写会把已读进度全部抹掉。
    if (
      defaultReadStatus !== undefined &&
      defaultReadStatus !== existingFeed.defaultReadStatus
    ) {
      await prisma.item.updateMany({
        where: {
          feedId: feedId,
          read: !defaultReadStatus // 只更新状态不同的 items
        },
        data: {
          read: defaultReadStatus
        }
      });
    }

    if (urlChanged || fallbackChanged) {
      // A failed fetch must not undo the address change: it is stored, and the
      // worker retries it under backoff if this attempt fails.
      try {
        const result = await syncFeed(feedId);
        return NextResponse.json({
          feed: updatedFeed,
          sync: { status: result.status, newItems: result.newItems, error: result.error }
        });
      } catch (syncError) {
        return NextResponse.json({
          feed: updatedFeed,
          sync: {
            status: "error",
            newItems: 0,
            error: syncError instanceof Error ? syncError.message : "未知错误"
          }
        });
      }
    }

    return NextResponse.json({ feed: updatedFeed });
  } catch (error) {
    console.error("Feed update error:", error);

    if (isUniqueConstraintError(error)) {
      return NextResponse.json({ error: "该 RSS 源已存在" }, { status: 409 });
    }

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "无效的输入数据" },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: "更新失败：" + (error instanceof Error ? error.message : "未知错误") },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: feedId } = await params;

    const existingFeed = await prisma.feed.findUnique({
      where: { id: feedId }
    });

    if (!existingFeed) {
      return NextResponse.json({ error: "Feed not found" }, { status: 404 });
    }

    if (existingFeed.userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await prisma.feed.delete({
      where: { id: feedId }
    });

    return NextResponse.json({ message: "Feed deleted successfully" });
  } catch (error) {
    console.error("Feed delete error:", error);
    return NextResponse.json(
      { error: "删除失败：" + (error instanceof Error ? error.message : "未知错误") },
      { status: 500 }
    );
  }
}
