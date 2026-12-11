// ONB-01: create the buyer company and the caller's Owner membership (WF-132).
import { buyerOnboardingSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { onboardBuyer } from "@/server/services/onboarding";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({
    status: 201,
    body: await onboardBuyer(session, body, { ip, userAgent }),
  }),
  {
    analyticsEvent: "buyer_onboarded",
    auth: "user",
    permission: "account.profile.manage",
    body: buyerOnboardingSchema,
    rateLimit: "write",
    operationId: "createBuyerOnboarding",
    idempotency: "optional",
  },
);
