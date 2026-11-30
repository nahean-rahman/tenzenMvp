-- M2 Discovery (docs/reviews/M2/scope.md §4 S1-S5, ADR-006):
--   S1 buyer address book `addresses` (ship-to / bill-to, one live default per company and type)
--   S2 `buyer_companies.version` (ADR-005, BUY-02)
--   S3 featured suppliers `supplier_companies.featured`, `featured_at`, `featured_position` (WF-011, BR-DISC-16)
--   S4 `saved_searches.kind` (search | filter_set), `last_seen_at`, `new_match_count` (WF-013, BR-DISC-17, CRON-09)
--   S5 `search_synonyms` (BR-GEN-17)
--   Search (ADR-006): products.search_vector gains `keywords` (weight B); new generated supplier_companies.search_vector;
--   filter indexes for incoterms, lead time, supplier division and years in business.
-- S6 (users.units), S8 (search log) and S9 (saved lists) are flag-only and deliberately not built. S7 (ticket channel
-- values) is a note in docs/DATABASE_SCHEMA.md, settled before M5.

-- CreateEnum
CREATE TYPE "saved_search_kind" AS ENUM ('search', 'filter_set');

-- CreateEnum
CREATE TYPE "address_type" AS ENUM ('ship_to', 'bill_to');

-- DropIndex (replaced by saved_searches_user_id_kind_idx, which still leads with the FK column)
DROP INDEX "saved_searches_user_id_idx";

-- AlterTable
ALTER TABLE "buyer_companies" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "saved_searches" ADD COLUMN     "kind" "saved_search_kind" NOT NULL DEFAULT 'search',
ADD COLUMN     "last_seen_at" TIMESTAMPTZ(3),
ADD COLUMN     "new_match_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "supplier_companies" ADD COLUMN     "featured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "featured_at" TIMESTAMPTZ(3),
ADD COLUMN     "featured_position" INTEGER;

-- CreateTable
CREATE TABLE "addresses" (
    "id" UUID NOT NULL,
    "buyer_company_id" UUID NOT NULL,
    "type" "address_type" NOT NULL,
    "label" TEXT NOT NULL,
    "contact_name" TEXT,
    "contact_phone" TEXT,
    "line1" TEXT NOT NULL,
    "line2" TEXT,
    "city" TEXT NOT NULL,
    "region" TEXT,
    "postcode" TEXT,
    "country" CHAR(2) NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_synonyms" (
    "id" UUID NOT NULL,
    "term" TEXT NOT NULL,
    "synonyms" TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "search_synonyms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "addresses_buyer_company_id_type_idx" ON "addresses"("buyer_company_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "search_synonyms_term_key" ON "search_synonyms"("term");

-- CreateIndex
CREATE INDEX "search_synonyms_synonyms_idx" ON "search_synonyms" USING GIN ("synonyms");

-- CreateIndex
CREATE INDEX "search_synonyms_updated_by_id_idx" ON "search_synonyms"("updated_by_id");

-- CreateIndex
CREATE INDEX "products_incoterms_idx" ON "products" USING GIN ("incoterms");

-- CreateIndex
CREATE INDEX "products_lead_time_days_idx" ON "products"("lead_time_days");

-- CreateIndex
CREATE INDEX "saved_searches_user_id_kind_idx" ON "saved_searches"("user_id", "kind");

-- CreateIndex
CREATE INDEX "supplier_companies_division_idx" ON "supplier_companies"("division");

-- CreateIndex
CREATE INDEX "supplier_companies_established_year_idx" ON "supplier_companies"("established_year");

-- AddForeignKey
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_synonyms" ADD CONSTRAINT "search_synonyms_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Rules Prisma cannot express (CHECKs, partial indexes).
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "buyer_companies" ADD CONSTRAINT "buyer_companies_version_ck" CHECK ("version" >= 1);

-- S1: non-blank address lines, ISO 3166-1 alpha-2 country, a deleted address is never the default.
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_ck" CHECK (
  "version" >= 1
  AND btrim("label") <> '' AND btrim("line1") <> '' AND btrim("city") <> ''
  AND "country" ~ '^[A-Z]{2}$'
  AND NOT ("is_default" AND "deleted_at" IS NOT NULL)
);
-- At most one live default ship-to and one live default bill-to per buyer company (BR-ACC-15).
CREATE UNIQUE INDEX "addresses_default_uq" ON "addresses" ("buyer_company_id", "type") WHERE "is_default" AND "deleted_at" IS NULL;

-- S3: featured exactly when featured_at is set; a slot position only while featured.
ALTER TABLE "supplier_companies" ADD CONSTRAINT "supplier_companies_featured_ck" CHECK (
  ("featured" = ("featured_at" IS NOT NULL))
  AND ("featured_position" IS NULL OR ("featured" AND "featured_position" >= 1))
);
-- WF-011 / CATL-09 reads the featured slots in position order.
CREATE INDEX "supplier_companies_featured_idx" ON "supplier_companies" ("featured_position", "featured_at") WHERE "featured" AND "deleted_at" IS NULL;

-- S4: counters never negative; the alerts job scans live searches with alerts on.
ALTER TABLE "saved_searches" ADD CONSTRAINT "saved_searches_ck" CHECK ("new_match_count" >= 0 AND btrim("name") <> '');
CREATE INDEX "saved_searches_alerts_idx" ON "saved_searches" ("last_run_at") WHERE "alerts_enabled" AND "deleted_at" IS NULL;

-- S5: terms and synonyms are stored normalised (lower case, trimmed, non-empty); a term is not its own synonym.
ALTER TABLE "search_synonyms" ADD CONSTRAINT "search_synonyms_ck" CHECK (
  "term" = lower(btrim("term")) AND "term" <> ''
  AND "synonyms" IS NOT NULL AND cardinality("synonyms") >= 1
  AND array_position("synonyms", NULL) IS NULL
  AND array_position("synonyms", '') IS NULL
  AND NOT ("term" = ANY ("synonyms"))
  AND lower(array_to_string("synonyms", '|')) = array_to_string("synonyms", '|')
);

-- ---------------------------------------------------------------------------------------------
-- Full-text search (ADR-006).
-- array_to_string() is STABLE, so a generated column cannot call it directly. This wrapper is IMMUTABLE, which is
-- true for text[] input (text output does not depend on any setting).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "tenzen_text_array_to_string"(arr text[]) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT array_to_string(arr, ' ') $$;

-- products.search_vector: name A, keywords B, materials B, description C, attributes D. A generated expression cannot
-- be altered in PostgreSQL 16, so the column (and its GIN index) is dropped and re-added; the table is rewritten once.
DROP INDEX IF EXISTS "products_search_vector_idx";
ALTER TABLE "products" DROP COLUMN "search_vector";
ALTER TABLE "products" ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce("name", '')), 'A') ||
    setweight(to_tsvector('english', coalesce(tenzen_text_array_to_string("keywords"), '')), 'B') ||
    setweight(to_tsvector('english', coalesce("materials", '')), 'B') ||
    setweight(to_tsvector('english', coalesce("description", '')), 'C') ||
    setweight(to_tsvector('english', coalesce("attributes", '{}'::jsonb)), 'D')
) STORED;
CREATE INDEX "products_search_vector_idx" ON "products" USING GIN ("search_vector");

-- supplier_companies.search_vector: legal and brand name A, main products B, about C.
ALTER TABLE "supplier_companies" ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce("legal_name", '')), 'A') ||
    setweight(to_tsvector('english', coalesce("brand_name", '')), 'A') ||
    setweight(to_tsvector('english', coalesce(tenzen_text_array_to_string("main_products"), '')), 'B') ||
    setweight(to_tsvector('english', coalesce("about", '')), 'C')
) STORED;
CREATE INDEX "supplier_companies_search_vector_idx" ON "supplier_companies" USING GIN ("search_vector");
