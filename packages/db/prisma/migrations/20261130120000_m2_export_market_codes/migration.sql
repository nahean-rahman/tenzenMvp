-- M2 CTO decision D10: export markets are the spec 04 §2 regions, stored as the codes of @tenzen/shared
-- EXPORT_MARKETS: US (USA), EU, UK, CA (Canada), JP (Japan), AU (Australia), ME (Middle East).
-- M1 forms, API and CSV import accepted 2-letter ISO country codes, and the seed used the spec labels. This data-only
-- migration maps every stored value onto the region codes (no schema change, so `migrate diff` stays empty):
--   * region codes and spec labels map to themselves ("USA" -> US, "Middle East" -> ME, "UK" -> UK, ...);
--   * ISO codes: US -> US, GB -> UK, CA, JP, AU; the 27 EU member states -> EU;
--     AE BH IL IQ IR JO KW LB OM PS QA SA SY YE -> ME (a stored "ME" is read as the region code, not Montenegro);
--   * any other value (e.g. "India", "IN", "CN") names no spec region and is dropped.
-- Result arrays are de-duplicated and ordered as EXPORT_MARKETS. Applies to supplier companies, live products, open
-- product revision snapshots and staged CSV import rows (so an approval or import commit cannot write old values back).
-- Rows are not version-bumped (ADR-005): the edit-visible meaning is unchanged for region values.

CREATE FUNCTION "tenzen_tmp_export_market_codes"(v TEXT[]) RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(array_agg(t.code ORDER BY array_position(ARRAY['US','EU','UK','CA','JP','AU','ME'], t.code)), '{}')
  FROM (
    SELECT DISTINCT m.code
    FROM unnest(COALESCE(v, '{}')) AS x(val)
    JOIN (VALUES
      ('US','US'), ('USA','US'), ('UNITED STATES','US'), ('UNITED STATES OF AMERICA','US'),
      ('EU','EU'), ('EUROPEAN UNION','EU'), ('EUROPE','EU'),
      ('UK','UK'), ('GB','UK'), ('UNITED KINGDOM','UK'), ('GREAT BRITAIN','UK'),
      ('CA','CA'), ('CANADA','CA'),
      ('JP','JP'), ('JAPAN','JP'),
      ('AU','AU'), ('AUSTRALIA','AU'),
      ('ME','ME'), ('MIDDLE EAST','ME'),
      ('AT','EU'), ('BE','EU'), ('BG','EU'), ('HR','EU'), ('CY','EU'), ('CZ','EU'), ('DK','EU'), ('EE','EU'),
      ('FI','EU'), ('FR','EU'), ('DE','EU'), ('GR','EU'), ('HU','EU'), ('IE','EU'), ('IT','EU'), ('LV','EU'),
      ('LT','EU'), ('LU','EU'), ('MT','EU'), ('NL','EU'), ('PL','EU'), ('PT','EU'), ('RO','EU'), ('SK','EU'),
      ('SI','EU'), ('ES','EU'), ('SE','EU'),
      ('AE','ME'), ('BH','ME'), ('IL','ME'), ('IQ','ME'), ('IR','ME'), ('JO','ME'), ('KW','ME'), ('LB','ME'),
      ('OM','ME'), ('PS','ME'), ('QA','ME'), ('SA','ME'), ('SY','ME'), ('YE','ME')
    ) AS m(src, code) ON m.src = upper(regexp_replace(btrim(x.val), '\s+', ' ', 'g'))
  ) t
$$;

UPDATE "supplier_companies"
SET "export_markets" = "tenzen_tmp_export_market_codes"("export_markets")
WHERE "export_markets" IS NOT NULL
  AND "export_markets" IS DISTINCT FROM "tenzen_tmp_export_market_codes"("export_markets");

UPDATE "products"
SET "export_markets" = "tenzen_tmp_export_market_codes"("export_markets")
WHERE "export_markets" IS NOT NULL
  AND "export_markets" IS DISTINCT FROM "tenzen_tmp_export_market_codes"("export_markets");

UPDATE "product_revisions"
SET "snapshot" = jsonb_set(
  "snapshot", '{exportMarkets}',
  to_jsonb("tenzen_tmp_export_market_codes"(ARRAY(SELECT jsonb_array_elements_text("snapshot"->'exportMarkets'))))
)
WHERE jsonb_typeof("snapshot"->'exportMarkets') = 'array';

UPDATE "product_imports"
SET "staged_rows" = jsonb_set("staged_rows", '{rows}', (
  SELECT COALESCE(jsonb_agg(
    CASE WHEN jsonb_typeof(e.r->'state'->'exportMarkets') = 'array'
      THEN jsonb_set(e.r, '{state,exportMarkets}',
        to_jsonb("tenzen_tmp_export_market_codes"(ARRAY(SELECT jsonb_array_elements_text(e.r->'state'->'exportMarkets')))))
      ELSE e.r END
    ORDER BY e.ord), '[]'::jsonb)
  FROM jsonb_array_elements("staged_rows"->'rows') WITH ORDINALITY AS e(r, ord)
))
WHERE jsonb_typeof("staged_rows"->'rows') = 'array';

DROP FUNCTION "tenzen_tmp_export_market_codes"(TEXT[]);
