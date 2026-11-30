// VPOL-01: public verification criteria (WF-089, WF-034; BR-VER-03, read-only BR-ADM-12).
import { route } from "@/server/http/route";
import { verificationCriteria } from "@/server/services/verification-policy";

export const dynamic = "force-dynamic";

export const GET = route(
  async () => ({
    body: await verificationCriteria(),
    headers: { "Cache-Control": "public, max-age=60, s-maxage=300" },
  }),
  { auth: "public", rateLimit: "public-read" },
);
