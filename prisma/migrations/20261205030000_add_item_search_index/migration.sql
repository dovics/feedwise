-- Search covers `title` + `description` only. `content` is deliberately left
-- out: `to_tsvector('simple', …)` cannot segment Chinese (the whole run of Han
-- characters becomes one token), a `tsvector` of the body is larger than the
-- body itself, and a body GIN index would multiply that — see docs/roadmap.md §3.
--
-- `pg_trgm` is needed before the trigram indexes; `CREATE EXTENSION` needs a
-- privileged role on a managed Postgres, so it stays here rather than in app
-- code that could run as a normal user.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Generated, not written by the app: Prisma never sends this column, and the
-- expression is the single source of truth for what "searchable" means.
ALTER TABLE "item" ADD COLUMN "search_tsv" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("description", ''))
  ) STORED;

-- English and mixed-script queries: `search_tsv @@ plainto_tsquery(...)`.
CREATE INDEX "item_search_tsv_idx" ON "item" USING GIN ("search_tsv");

-- Chinese queries fall back to `ILIKE '%…%'` (correct semantics, no word
-- segmentation needed). The trigram indexes keep those from being a Seq Scan
-- once the pattern reaches 3+ characters.
CREATE INDEX "item_title_trgm_idx" ON "item" USING GIN ("title" gin_trgm_ops);
CREATE INDEX "item_description_trgm_idx" ON "item" USING GIN ("description" gin_trgm_ops);
