import { prisma } from "./prisma";
import bcrypt from "bcryptjs";

const DEFAULT_ADMIN_EMAIL = "admin@feedwise.local";
const globalForInit = globalThis as unknown as {
  isInitializing: boolean;
  initializationPromise: Promise<void> | undefined;
};

interface SystemConfigItem {
  key: string;
  value: string;
  description: string;
}

const DEFAULT_SYSTEM_CONFIGS: SystemConfigItem[] = [
  {
    key: "OPENAI_BASE_URL",
    value: process.env.OPENAI_BASE_URL || "",
    description: "OpenAI API 基础 URL"
  },
  {
    key: "OPENAI_API_KEY",
    value: process.env.OPENAI_API_KEY || "",
    description: "OpenAI API 密钥"
  },
  {
    key: "OPENAI_MODEL",
    value: process.env.OPENAI_MODEL || "",
    description: "OpenAI 模型名称"
  },
  {
    key: "max_items_per_feed",
    value: process.env.MAX_ITEMS_PER_FEED || "300",
    description: "每个订阅源保留的最大文章数量（超出时删除最旧的条目）"
  },
  {
    key: "CONTENT_FETCH_ENABLED",
    value: process.env.CONTENT_FETCH_ENABLED || "true",
    description: "是否抓取文章正文（阅读页优先显示正文）"
  },
  {
    key: "CONTENT_FETCH_MAX_ITEMS_PER_CYCLE",
    value: process.env.CONTENT_FETCH_MAX_ITEMS_PER_CYCLE || "100",
    description: "每轮正文抓取的最大条目数"
  },
  {
    key: "CONTENT_FETCH_HOST_BLOCKLIST",
    value:
      process.env.CONTENT_FETCH_HOST_BLOCKLIST ||
      "t.me,telegram.*,news.ycombinator.com,producthunt.com,v2ex.com",
    description: "不抓取正文的域名（逗号分隔，支持 * 通配）"
  },
  {
    key: "SYNC_INTERVAL_MINUTES",
    value: process.env.SYNC_INTERVAL_MINUTES || "10",
    description: "同步任务运行间隔（分钟）"
  },
  {
    key: "SYNC_CONCURRENCY",
    value: process.env.SYNC_CONCURRENCY || "5",
    description: "同步任务并发数"
  },
  {
    key: "SYNC_BATCH_SIZE",
    value: process.env.SYNC_BATCH_SIZE || "500",
    description: "同步批处理大小"
  },
  {
    key: "EMBEDDING_ENABLED",
    value: process.env.EMBEDDING_ENABLED || "true",
    description: "是否启用向量嵌入"
  },
  {
    key: "EMBEDDING_BASE_URL",
    value: process.env.EMBEDDING_BASE_URL || "",
    description: "向量嵌入 API 基础 URL（留空则使用 OPENAI_BASE_URL）"
  },
  {
    key: "EMBEDDING_API_KEY",
    value: process.env.EMBEDDING_API_KEY || "",
    description: "向量嵌入 API 密钥（留空则使用 OPENAI_API_KEY）"
  },
  {
    key: "EMBEDDING_MODEL",
    value: process.env.EMBEDDING_MODEL || "text-embedding-3-small",
    description: "向量嵌入模型名称"
  },
  {
    key: "AI_SCORING_ENABLED",
    value: process.env.AI_SCORING_ENABLED || "true",
    description: "是否启用 AI 打分"
  },
  {
    key: "AI_SCORE_MODEL",
    value: process.env.AI_SCORE_MODEL || "",
    description: "AI 打分模型名称（留空则使用 OPENAI_MODEL）"
  },
  {
    key: "AI_SCORE_BATCH_SIZE",
    value: process.env.AI_SCORE_BATCH_SIZE || "10",
    description: "AI 打分批处理大小"
  },
  {
    key: "AI_SCORE_CONCURRENCY",
    value: process.env.AI_SCORE_CONCURRENCY || "2",
    description: "AI 打分并发数"
  },
  {
    key: "AI_SCORE_MAX_ITEMS_PER_CYCLE",
    value: process.env.AI_SCORE_MAX_ITEMS_PER_CYCLE || "200",
    description: "每轮 AI 打分的最大条目数"
  },
  {
    key: "SCORING_ENABLED",
    value: process.env.SCORING_ENABLED || "true",
    description: "是否启用推荐打分"
  },
  {
    key: "SCORE_WINDOW_DAYS",
    value: process.env.SCORE_WINDOW_DAYS || "30",
    description: "打分窗口天数"
  },
  {
    key: "RATING_LOOKBACK_DAYS",
    value: process.env.RATING_LOOKBACK_DAYS || "180",
    description: "评分回溯天数"
  },
  {
    key: "RATING_HALF_LIFE_DAYS",
    value: process.env.RATING_HALF_LIFE_DAYS || "90",
    description: "评分半衰期（天）"
  },
  {
    key: "SCORE_MIN_INTERVAL_MINUTES",
    value: process.env.SCORE_MIN_INTERVAL_MINUTES || "10",
    description: "两次打分之间的最小间隔（分钟）"
  },
  {
    key: "RECOMMEND_MIN_SCORE",
    value: process.env.RECOMMEND_MIN_SCORE || "0.55",
    description: "推荐最低分数"
  }
];

async function initializeSystemConfigs() {
  console.log("[System Config] Initializing system configurations...");

  for (const config of DEFAULT_SYSTEM_CONFIGS) {
    try {
      const existing = await prisma.systemConfig.findUnique({
        where: { key: config.key }
      });

      if (!existing) {
        try {
          await prisma.systemConfig.create({
            data: config
          });
          console.log(`[System Config] Created config: ${config.key}`);
        } catch (error) {
          const prismaError = error as { code?: string };
          if (prismaError.code !== 'P2002') {
            throw error;
          }
          console.log(`[System Config] Config already exists (race condition): ${config.key}`);
        }
      } else {
        console.log(`[System Config] Config already exists: ${config.key}`);
      }
    } catch (error) {
      console.error(`[System Config] Error processing config ${config.key}:`, error);
      throw error;
    }
  }

  console.log("[System Config] System configurations initialized");
}

async function initializeDefaultAdmin() {
  console.log("[Default Admin] Initializing default admin user...");

  const defaultAdminPassword = process.env.DEFAULT_ADMIN_PASSWORD;

  if (!defaultAdminPassword) {
    console.error("[Default Admin] ERROR: DEFAULT_ADMIN_PASSWORD environment variable is not set!");
    console.error("[Default Admin] Please set DEFAULT_ADMIN_PASSWORD in your environment variables.");
    console.error("[Default Admin] Application cannot start without default admin user.");
    throw new Error("DEFAULT_ADMIN_PASSWORD environment variable is required");
  }

  try {
    const existingAdmin = await prisma.user.findUnique({
      where: { email: DEFAULT_ADMIN_EMAIL }
    });

    if (existingAdmin) {
      console.log(`[Default Admin] Default admin user already exists: ${DEFAULT_ADMIN_EMAIL}`);
      return;
    }

    console.log(`[Default Admin] Creating default admin user: ${DEFAULT_ADMIN_EMAIL}`);

    const hashedPassword = await bcrypt.hash(defaultAdminPassword, 10);

    const defaultAdmin = await prisma.user.create({
      data: {
        email: DEFAULT_ADMIN_EMAIL,
        password: hashedPassword,
        name: "Default Admin",
        role: "SUPER_ADMIN"
      }
    });

    console.log(`[Default Admin] Default admin user created successfully (ID: ${defaultAdmin.id})`);
  } catch (error) {
    const prismaError = error as { code?: string };
    if (prismaError.code === 'P2002') {
      console.log(`[Default Admin] Default admin user already exists (race condition): ${DEFAULT_ADMIN_EMAIL}`);
      return;
    }
    throw error;
  }
}

export async function initializeApplication() {
  if (!globalForInit.isInitializing && globalForInit.initializationPromise) {
    return globalForInit.initializationPromise;
  }

  if (globalForInit.isInitializing) {
    while (globalForInit.isInitializing) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return globalForInit.initializationPromise;
  }

  globalForInit.isInitializing = true;

  globalForInit.initializationPromise = (async () => {
    try {
      console.log("[Initialization] Starting application initialization...");

      await initializeSystemConfigs();
      await initializeDefaultAdmin();

      console.log("[Initialization] Application initialized successfully");
    } catch (error) {
      console.error("[Initialization] Initialization error:", error);
      throw error;
    } finally {
      globalForInit.isInitializing = false;
    }
  })();

  return globalForInit.initializationPromise;
}

export function isInitialized() {
  return !!globalForInit.initializationPromise;
}
