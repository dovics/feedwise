-- "Save for later" lives on the item row itself: single-user deployment, so a
-- join table would only add indirection. Kept independent of `item_rating`;
-- see the comment in schema.prisma.
ALTER TABLE "item" ADD COLUMN     "bookmarked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "bookmarked_at" TIMESTAMP(3);

-- Backs both the bookmark filter in the list query and the newest-first
-- bookmark ordering.
CREATE INDEX "item_bookmarked_bookmarked_at_idx" ON "item"("bookmarked", "bookmarked_at");
