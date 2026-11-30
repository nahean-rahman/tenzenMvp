-- Feature flag names follow docs/FEATURE_INVENTORY.md. Earlier seeds also wrote two duplicate names for the D-10
-- flags FF_PRODUCT_CSV_IMPORT (WF-042) and FF_MODERATION_APPEALS (WF-043). Data-only and idempotent: deleting rows
-- that no longer exist is a no-op, and no code reads these keys.
DELETE FROM "feature_flags" WHERE "key" IN ('FF_BULK_IMPORT', 'FF_MODERATION_APPEAL');
