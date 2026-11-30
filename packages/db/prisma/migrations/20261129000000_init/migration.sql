-- Extensions used by search (pg_trgm) and case-insensitive emails/slugs (citext).
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
CREATE EXTENSION IF NOT EXISTS "citext";

-- Counter per public-ID prefix (ORD-24018 etc.).
CREATE TABLE "id_counter" (
    "prefix" TEXT NOT NULL,
    "value" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "id_counter_pkey" PRIMARY KEY ("prefix")
);
