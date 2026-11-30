-- Drop the feed-level rating columns; personalization is item-based only.
ALTER TABLE "feed" DROP COLUMN IF EXISTS "rating";
ALTER TABLE "feed" DROP COLUMN IF EXISTS "rating_updated_at";

-- Force a rescore so stored tag preferences are rebuilt from item signals.
UPDATE "user_preference" SET "needs_rescore" = true;
