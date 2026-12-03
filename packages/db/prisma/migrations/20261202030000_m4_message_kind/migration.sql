-- M4 T4-16b (consolidation; contract OrderMessage `kind` on ORD-09 / SORD-11, enum [message, change_request]):
--   * messages.kind: nullable; SORD-05 Request changes writes `change_request`. Null reads as `message`, so existing
--     rows and every other thread type need no value.
--   * Backfill: order-thread messages that SORD-05 marked only through the `order.changes_requested` audit row
--     (`metadata.messageId`) before this column existed.

-- CreateEnum
CREATE TYPE "message_kind" AS ENUM ('message', 'change_request');

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "kind" "message_kind";

-- Backfill change requests from their audit rows.
UPDATE "messages" m SET "kind" = 'change_request'
  FROM "audit_logs" a
 WHERE a."action" = 'order.changes_requested'
   AND a."metadata" ->> 'messageId' = m."id"::text
   AND m."thread_type" = 'order';
