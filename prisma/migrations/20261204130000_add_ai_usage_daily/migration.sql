-- CreateEnum
CREATE TYPE "AiUsageKind" AS ENUM ('EMBEDDING', 'AI_SCORE', 'SUMMARY', 'CATEGORIZE');

-- CreateTable
CREATE TABLE "ai_usage_daily" (
    "date" DATE NOT NULL,
    "kind" "AiUsageKind" NOT NULL,
    "model" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_usage_daily_pkey" PRIMARY KEY ("date","kind","model")
);
