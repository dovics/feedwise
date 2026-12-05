-- `max_items_per_feed` was seeded at install time but never read by any code,
-- so its stored value was never a real policy. R1+R7 makes it effective with a
-- documented default of 300; align rows still carrying the old dead default so
-- an upgrade does not silently enforce 100 instead. A value an operator has
-- since changed is left alone.
UPDATE "systemconfig"
SET "value" = '300',
    "updated_at" = CURRENT_TIMESTAMP
WHERE "key" = 'max_items_per_feed'
  AND "value" = '100';
