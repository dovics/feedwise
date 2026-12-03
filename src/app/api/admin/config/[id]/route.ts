import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { resetSkippedEmbeddings } from "@/lib/sync/embedding-recovery";
import { z } from "zod";

const updateConfigSchema = z.object({
  value: z.string()
});

/**
 * Keys whose change can make previously `SKIPPED` embeddings valid again: a
 * new endpoint, key or model means the 4xx that skipped them may no longer
 * apply, so those rows are re-queued.
 */
const EMBEDDING_CONNECTION_KEYS = new Set([
  "EMBEDDING_BASE_URL",
  "EMBEDDING_API_KEY",
  "EMBEDDING_MODEL",
]);

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role || "")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    const body = await req.json();
    const { value } = updateConfigSchema.parse(body);

    const previous = await prisma.systemConfig.findUnique({
      where: { key: id },
      select: { value: true },
    });

    const updatedConfig = await prisma.systemConfig.upsert({
      where: { key: id },
      update: { value, updatedAt: new Date() },
      create: {
        key: id,
        value,
        description: getDescriptionForKey(id)
      }
    });

    // Make the new value visible to `getSyncConfig()` (60s cache) right away,
    // so the next worker cycle and the scoring endpoints use it.
    resetSyncConfigCache();

    // A changed embedding connection can unblock rows that were skipped by an
    // unsupported endpoint; re-queue them so the fix takes effect without a
    // manual step. An unchanged value must not disturb the queue.
    if (EMBEDDING_CONNECTION_KEYS.has(id) && previous?.value !== value) {
      await resetSkippedEmbeddings();
    }

    return NextResponse.json({ config: updatedConfig });
  } catch (error) {
    console.error("Config update error:", error);

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "无效的配置值" },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: "更新配置失败：" + (error instanceof Error ? error.message : "未知错误") },
      { status: 500 }
    );
  }
}

function getDescriptionForKey(key: string): string | null {
  const descriptions: Record<string, string> = {
    "REGISTRATION_ENABLED": "是否允许新用户注册",
    "OPENAI_BASE_URL": "OpenAI API 基础 URL",
    "OPENAI_API_KEY": "OpenAI API 密钥",
    "OPENAI_MODEL": "用于 RSS 分类的大模型名称",
    "SYNC_INTERVAL_MINUTES": "同步任务运行间隔（分钟）",
    "SYNC_CONCURRENCY": "同步任务并发数",
    "SYNC_BATCH_SIZE": "同步批处理大小",
    "EMBEDDING_ENABLED": "是否启用向量嵌入",
    "EMBEDDING_BASE_URL": "向量嵌入 API 基础 URL（留空则使用 OPENAI_BASE_URL）",
    "EMBEDDING_API_KEY": "向量嵌入 API 密钥（留空则使用 OPENAI_API_KEY）",
    "EMBEDDING_MODEL": "向量嵌入模型名称",
    "AI_SCORING_ENABLED": "是否启用 AI 打分",
    "AI_SCORE_MODEL": "AI 打分模型名称（留空则使用 OPENAI_MODEL）",
    "AI_SCORE_BATCH_SIZE": "AI 打分批处理大小",
    "AI_SCORE_CONCURRENCY": "AI 打分并发数",
    "AI_SCORE_MAX_ITEMS_PER_CYCLE": "每轮 AI 打分的最大条目数",
    "SCORING_ENABLED": "是否启用推荐打分",
    "SCORE_WINDOW_DAYS": "打分窗口天数",
    "RATING_LOOKBACK_DAYS": "评分回溯天数",
    "RATING_HALF_LIFE_DAYS": "评分半衰期（天）",
    "SCORE_MIN_INTERVAL_MINUTES": "两次打分之间的最小间隔（分钟）",
    "RECOMMEND_MIN_SCORE": "推荐最低分数"
  };
  return descriptions[key] || null;
}