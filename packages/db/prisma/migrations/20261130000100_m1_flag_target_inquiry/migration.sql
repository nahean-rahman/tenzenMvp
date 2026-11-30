-- Data-only: `inquiry` flag rules were stored on the `message` enum value with conditions.apiTarget = 'inquiry'
-- (before 20261130000000_m1_supply_fields added the `inquiry` value). A separate migration because PostgreSQL does not
-- allow using an enum value in the transaction that added it.
UPDATE "flag_hits" h
SET "target_type" = 'inquiry'
FROM "flag_rules" r
WHERE h."rule_id" = r."id" AND h."target_type" = 'message' AND r."target" = 'message'
  AND r."conditions" ->> 'apiTarget' = 'inquiry';

UPDATE "flag_rules"
SET "target" = 'inquiry'
WHERE "target" = 'message' AND "conditions" ->> 'apiTarget' = 'inquiry';
