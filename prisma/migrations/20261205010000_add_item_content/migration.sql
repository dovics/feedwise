-- CreateEnum
CREATE TYPE "ContentStatus" AS ENUM ('PENDING', 'DONE', 'SKIPPED', 'FAILED');

-- AlterTable
ALTER TABLE "item" ADD COLUMN     "content" TEXT,
ADD COLUMN     "content_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "content_fetched_at" TIMESTAMP(3),
ADD COLUMN     "content_status" "ContentStatus" NOT NULL DEFAULT 'PENDING';

-- CreateIndex
CREATE INDEX "item_content_status_idx" ON "item"("content_status");
