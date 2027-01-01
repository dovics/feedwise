-- AlterTable
ALTER TABLE "feed" ADD COLUMN     "last_attempt_at" TIMESTAMP(3),
ADD COLUMN     "last_error_at" TIMESTAMP(3),
ADD COLUMN     "last_error_detail" JSONB,
ADD COLUMN     "last_success_url" TEXT;

-- Before fallback URLs existed every successful fetch came from the primary
-- address, so the primary `url` is the accurate value for the new column.
UPDATE "feed"
SET "last_success_url" = "url"
WHERE "last_success_at" IS NOT NULL
  AND "last_success_url" IS NULL;

-- Failing feeds only ever tried their primary address, so the existing error
-- text is the per-candidate detail for that one candidate.
UPDATE "feed"
SET "last_error_detail" = jsonb_build_array(
  jsonb_build_object('url', "url", 'error', "last_error")
)
WHERE "last_error" IS NOT NULL
  AND "last_error_detail" IS NULL;
