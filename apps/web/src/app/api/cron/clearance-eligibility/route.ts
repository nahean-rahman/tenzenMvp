// CRON-06 GET /api/cron/clearance-eligibility: proposed automatic clearance (BR-PAY-09, B-14); 404 unless FF_AUTO_CLEAR.
// Eligibility itself is a query predicate (CTO D2), so nothing is scheduled on staging (T5-31).
import { cronRoute } from "@/server/http/cron";
import { flagGate } from "@/server/http/flag-gate";
import { runClearanceEligibility } from "@/server/services/finance/jobs";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_AUTO_CLEAR",
  cronRoute((at) => runClearanceEligibility(at)),
);
