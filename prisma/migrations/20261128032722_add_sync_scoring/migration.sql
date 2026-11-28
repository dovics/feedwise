/*
  Warnings:

  - A unique constraint covering the columns `[feed_id,guid]` on the table `item` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "EmbeddingStatus" AS ENUM ('PENDING', 'DONE', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "AIScoreStatus" AS ENUM ('PENDING', 'DONE', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "ItemEventType" AS ENUM ('OPEN_READER', 'OPEN_EXTERNAL', 'DISMISS');

-- AlterTable
ALTER TABLE "feed" ADD COLUMN     "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "etag" TEXT,
ADD COLUMN     "last_error" TEXT,
ADD COLUMN     "last_fetched_at" TIMESTAMP(3),
ADD COLUMN     "last_modified" TEXT,
ADD COLUMN     "last_success_at" TIMESTAMP(3),
ADD COLUMN     "next_fetch_at" TIMESTAMP(3),
ADD COLUMN     "rating" INTEGER,
ADD COLUMN     "rating_updated_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "item" ADD COLUMN     "ai_score_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ai_score_status" "AIScoreStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "content_hash" TEXT,
ADD COLUMN     "embedding_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "embedding_status" "EmbeddingStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "guid" TEXT,
ADD COLUMN     "priority_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "score_updated_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "item_rating" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "item_rating_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_event" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "type" "ItemEventType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "item_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_embedding" (
    "id" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_embedding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_score" (
    "id" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "importance" DOUBLE PRECISION NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_score_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_preference" (
    "user_id" TEXT NOT NULL,
    "vector" DOUBLE PRECISION[] DEFAULT ARRAY[]::DOUBLE PRECISION[],
    "vector_updated_at" TIMESTAMP(3),
    "needs_rescore" BOOLEAN NOT NULL DEFAULT true,
    "rescore_requested_at" TIMESTAMP(3),
    "last_scored_at" TIMESTAMP(3),
    "positive_count" INTEGER NOT NULL DEFAULT 0,
    "negative_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "user_preference_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "user_tag_preference" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "tag" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sample_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_tag_preference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "item_rating_user_id_updated_at_idx" ON "item_rating"("user_id", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "item_rating_user_id_item_id_key" ON "item_rating"("user_id", "item_id");

-- CreateIndex
CREATE INDEX "item_event_user_id_created_at_idx" ON "item_event"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "item_event_item_id_type_idx" ON "item_event"("item_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "content_embedding_hash_key" ON "content_embedding"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "content_score_hash_key" ON "content_score"("hash");

-- CreateIndex
CREATE INDEX "user_tag_preference_user_id_score_idx" ON "user_tag_preference"("user_id", "score");

-- CreateIndex
CREATE UNIQUE INDEX "user_tag_preference_user_id_tag_key" ON "user_tag_preference"("user_id", "tag");

-- CreateIndex
CREATE INDEX "feed_next_fetch_at_idx" ON "feed"("next_fetch_at");

-- CreateIndex
CREATE INDEX "item_feed_id_idx" ON "item"("feed_id");

-- CreateIndex
CREATE INDEX "item_feed_id_link_idx" ON "item"("feed_id", "link");

-- CreateIndex
CREATE INDEX "item_read_pub_date_idx" ON "item"("read", "pub_date");

-- CreateIndex
CREATE INDEX "item_read_idx" ON "item"("read");

-- CreateIndex
CREATE INDEX "item_title_idx" ON "item"("title");

-- CreateIndex
CREATE INDEX "item_content_hash_idx" ON "item"("content_hash");

-- CreateIndex
CREATE INDEX "item_embedding_status_idx" ON "item"("embedding_status");

-- CreateIndex
CREATE INDEX "item_ai_score_status_idx" ON "item"("ai_score_status");

-- CreateIndex
CREATE INDEX "item_feed_id_priority_score_idx" ON "item"("feed_id", "priority_score");

-- CreateIndex
CREATE INDEX "item_read_priority_score_idx" ON "item"("read", "priority_score");

-- CreateIndex
CREATE UNIQUE INDEX "item_feed_id_guid_key" ON "item"("feed_id", "guid");

-- AddForeignKey
ALTER TABLE "item_rating" ADD CONSTRAINT "item_rating_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_rating" ADD CONSTRAINT "item_rating_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_event" ADD CONSTRAINT "item_event_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_event" ADD CONSTRAINT "item_event_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_preference" ADD CONSTRAINT "user_preference_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_tag_preference" ADD CONSTRAINT "user_tag_preference_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Mark historical rows as skipped so sync does not backfill existing items
UPDATE "item" SET "embedding_status" = 'SKIPPED', "ai_score_status" = 'SKIPPED';
