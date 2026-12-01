-- M2 contract fields (docs/reviews/M2/scope.md CTO decision D11 f):
--   notification_preferences.in_app_enabled: the in-app column of the BR-NOT-17 in-app x email matrix. Existing rows
--     (which only stored the e-mail choice) get in-app on, the default.
--   inquiries.share_business_card: the inquiry modal's "Share my business card" toggle (04 §3, INQ-01), default off.
-- Ticket requester fields and users.units are not added (they wait for their flags).

-- AlterTable
ALTER TABLE "inquiries" ADD COLUMN     "share_business_card" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "notification_preferences" ADD COLUMN     "in_app_enabled" BOOLEAN NOT NULL DEFAULT true;
