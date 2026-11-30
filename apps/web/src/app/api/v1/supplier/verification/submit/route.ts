// VER-05 submit (or resubmit) the verification case; also WF-036 "Submit profile for review" (no SUP-06).
// Owner only (supplier.verification.submit). FF_VERIFICATION_SUBMIT_CHECK / FF_VERIFICATION_NEW_CASE (B-49) are off.
import { verificationSubmitSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { submitVerification } from "@/server/services/verification";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ body: await submitVerification(session, body, { ip, userAgent }) }),
  { auth: "user", permission: "supplier.verification.submit", body: verificationSubmitSchema, rateLimit: "write" },
);
