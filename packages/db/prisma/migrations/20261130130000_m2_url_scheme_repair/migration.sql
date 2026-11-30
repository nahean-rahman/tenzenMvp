-- Security review M2 L-4: `urlSchema` (@tenzen/shared) now accepts only http and https URLs (max 2048). Earlier
-- writes accepted any scheme (javascript:, data:, file:, ms-officecmd:, ...), and M2 renders the supplier website as a
-- public link. This data-only repair (no schema change, so `migrate diff` stays empty) clears every stored value the
-- new schema would refuse, so nothing written before the fix can be rendered as a link or written back:
--   * buyer_companies.website, supplier_companies.website, products.video_url: set to NULL;
--   * product_revisions.snapshot->'videoUrl' (open edits that an approval would copy onto the product): JSON null.
-- Guarded: only values that are not an http(s) URL, or that are longer than 2048 characters, are touched; valid rows
-- and updated_at / version are left as they are (ADR-005: the visible value of a valid row does not change).

UPDATE "buyer_companies"
SET "website" = NULL
WHERE "website" IS NOT NULL AND ("website" !~* '^https?://' OR length("website") > 2048);

UPDATE "supplier_companies"
SET "website" = NULL
WHERE "website" IS NOT NULL AND ("website" !~* '^https?://' OR length("website") > 2048);

UPDATE "products"
SET "video_url" = NULL
WHERE "video_url" IS NOT NULL AND ("video_url" !~* '^https?://' OR length("video_url") > 2048);

UPDATE "product_revisions"
SET "snapshot" = jsonb_set("snapshot", '{videoUrl}', 'null'::jsonb)
WHERE jsonb_typeof("snapshot") = 'object'
  AND jsonb_typeof("snapshot"->'videoUrl') = 'string'
  AND (("snapshot"->>'videoUrl') !~* '^https?://' OR length("snapshot"->>'videoUrl') > 2048);
